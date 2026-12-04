import { readFileSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { maskCpf } from '@/lib/cpf.js';
import { MINUTE } from '@/lib/time.js';
import type { FreeText, FreeTextTranslator } from '@/modules/content-translations/content-translations.free-text.js';
import { documentLayout } from '@/modules/clinical-documents/clinical-documents.pdf.js';
import { localizeDocuments } from '@/modules/clinical-documents/clinical-documents.texts.js';
import { validUntilOf } from '@/modules/clinical-documents/clinical-documents.validity.js';
import type { ClinicalDocument } from '@/modules/clinical-documents/clinical-documents.model.js';
import type { SignatureCheckView } from '@/modules/document-signing/document-signing.model.js';
import { agendaHelpers, UNKNOWN_ID, type Attending, type Item } from './support/agenda.js';
import { binary } from './support/binary.js';
import { slot } from './support/bookings.js';
import { valueOf } from './support/lab.js';
import { createDoctor, setupClinic, type Clinic } from './support/doctors.js';
import { as, cpfFor, signUp, START } from './support/users.js';

let context: Clinic;
let party: Attending;
let otherDoctor: string;
let otherPatient: string;

const PATIENT_EMAIL = 'documentos@email.com';
const LONG_CODE = /^DOC-[0-9A-HJKMNP-TV-Z]{10}$/;

beforeAll(async () => {
  context = await setupClinic();
  const created = await createDoctor(context, 'documentos.medico@email.com', 'Dra. Documentos Teste', '700030');
  const other = await createDoctor(context, 'outro.medico@email.com', 'Dr. Outro Teste', '700031');
  party = { patient: await signUp(context.app, PATIENT_EMAIL, 'Paula Documentos'), doctor: created.token, owner: created.doctor };
  otherDoctor = other.token;
  otherPatient = await signUp(context.app, 'outra.paciente@email.com');
}, 60_000);

const { book, confirm, started } = agendaHelpers(() => context);

const DAYS = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-21', '2026-12-22'];
let taken = 0;
const nextStart = () => {
  const index = taken++;
  const minutes = 11 * 60 + (index % 8) * 30;
  const time = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  return slot(DAYS[Math.floor(index / 8)] ?? '2026-12-23', time);
};
let past = 0;
const startedToday = () => started(party, nextStart(), new Date(START.getTime() - ++past * 30 * 60_000).toISOString());

const issue = (token: string, id: string, body: Record<string, unknown>) =>
  request(context.app).post(`/api/doctor/appointments/${id}/documents`).set(as(token)).send(body);
const listOf = (token: string, id: string, query: Record<string, string | number> = {}) =>
  request(context.app).get(`/api/doctor/appointments/${id}/documents`).query(query).set(as(token));
const revoke = (token: string, id: string, reason: string) =>
  request(context.app).post(`/api/doctor/documents/${id}/revoke`).set(as(token)).send({ reason });
const pdf = (token: string, path: string, language = 'pt-BR') =>
  request(context.app).get(path).set(as(token)).set('Accept-Language', language).buffer(true).parse(binary);
const verify = (code: string) => request(context.app).get(`/api/documents/verify/${code}`);

const prescription = {
  kind: 'prescription',
  content: {
    items: [
      { medication: 'Amoxicilina 500 mg', dosage: '1 cápsula de 8 em 8 horas', quantity: '21 cápsulas' },
      { medication: 'Dipirona 1 g', dosage: 'Se dor', instructions: 'No máximo 4 vezes ao dia.' },
    ],
  },
};

const certificate = (content: Record<string, unknown>) => ({
  kind: 'certificate',
  content: { startDate: '2026-11-20', days: 3, includeCid: false, ...content },
});

async function issued(body: Record<string, unknown> = prescription, appointment?: Item): Promise<ClinicalDocument> {
  const target = appointment ?? (await startedToday());
  return (await issue(party.doctor, target.id, body).expect(201)).body as ClinicalDocument;
}

describe('POST /api/doctor/appointments/:id/documents', () => {
  it('issues a prescription, keeps the text as written and tells the patient', async () => {
    const appointment = await startedToday();

    const response = await issue(party.doctor, appointment.id, prescription).set('Accept-Language', 'en');

    expect(response.status).toBe(201);
    const document = response.body as ClinicalDocument;
    expect(document).toMatchObject({
      bookingId: appointment.id,
      kind: 'prescription',
      locale: 'en',
      issuedAt: START.toISOString(),
      revokedAt: null,
      revokeReason: null,
      doctor: { fullName: 'Dra. Documentos Teste', registryNumber: '700030', registryUf: 'SP' },
      content: {
        items: [
          { medication: 'Amoxicilina 500 mg', dosage: '1 cápsula de 8 em 8 horas', quantity: '21 cápsulas', instructions: null },
          { medication: 'Dipirona 1 g', dosage: 'Se dor', instructions: 'No máximo 4 vezes ao dia.', quantity: null },
        ],
      },
    });
    expect(document.verificationCode).toMatch(LONG_CODE);
    const notices = await context.db.execute<{ type: string; params: Record<string, unknown> }>(
      sql`select type, params from notifications where booking_id = ${appointment.id} and audience_role = 'patient' and type = 'document_issued'`,
    );
    expect(notices.rows).toEqual([{ type: 'document_issued', params: { kind: 'prescription', startsAt: appointment.startsAt } }]);
    const audit = await context.db.execute<{ metadata: Record<string, unknown> }>(
      sql`select metadata from audit_logs where action = 'clinical_document.issued' and entity_id = ${document.id}`,
    );
    expect(audit.rows).toEqual([{ metadata: { bookingId: appointment.id, kind: 'prescription' } }]);
    await vi.waitFor(() =>
      expect(context.mailer.sent.filter((message) => message.to === PATIENT_EMAIL).map((message) => message.subject)).toContain(
        'Novo documento da sua consulta · Saúde+',
      ),
    );
  });

  it('issues for a completed appointment', async () => {
    const appointment = await startedToday();
    await request(context.app)
      .post(`/api/appointments/${appointment.id}/complete`)
      .set(as(party.doctor))
      .send({ startsAt: appointment.startsAt })
      .expect(200);

    expect((await issue(party.doctor, appointment.id, prescription)).status).toBe(201);
  });

  it('refuses appointments that are pending or have not started yet', async () => {
    const pending = await book(party.patient, party.owner, nextStart());
    const upcoming = await book(party.patient, party.owner, nextStart());
    await confirm(party.doctor, upcoming.id, { startsAt: upcoming.startsAt }).expect(200);

    for (const { id } of [pending, upcoming]) {
      const response = await issue(party.doctor, id, prescription);
      expect(response.status).toBe(409);
      expect(response.body).toMatchObject({ code: 'INVALID_STATE' });
    }
  });

  it('answers as missing to other doctors and refuses patients', async () => {
    const appointment = await startedToday();

    expect((await issue(otherDoctor, appointment.id, prescription)).status).toBe(404);
    expect((await issue(otherDoctor, UNKNOWN_ID, prescription)).status).toBe(404);
    expect((await issue(party.patient, appointment.id, prescription)).status).toBe(403);
    expect((await listOf(otherDoctor, appointment.id)).status).toBe(404);
  });

  it.each([
    ['no medication', { kind: 'prescription', content: { items: [] } }],
    ['too many medications', { kind: 'prescription', content: { items: Array.from({ length: 21 }, () => prescription.content.items[0]) } }],
    ['a long medication', { kind: 'prescription', content: { items: [{ medication: 'x'.repeat(121), dosage: '1' }] } }],
    ['an unknown kind', { kind: 'referral', content: {} }],
    ['a CID without consent', certificate({ cid: 'J11' })],
    ['consent without a CID', certificate({ includeCid: true })],
    ['a malformed CID', certificate({ includeCid: true, cid: 'gripe' })],
    ['zero days', certificate({ days: 0 })],
    ['91 days', certificate({ days: 91 })],
    ['a declaration with only the start', { kind: 'attendance_declaration', content: { startsAt: '2026-11-20T11:00:00.000Z' } }],
    [
      'a declaration ending before it starts',
      { kind: 'attendance_declaration', content: { startsAt: '2026-11-20T12:00:00.000Z', endsAt: '2026-11-20T11:00:00.000Z' } },
    ],
  ])('rejects %s', async (_case, body) => {
    const response = await issue(party.doctor, UNKNOWN_ID, body);

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('stores the CID only with the patient consent', async () => {
    const appointment = await startedToday();

    const without = await issued(certificate({ note: 'Repouso.' }), appointment);
    const withCid = await issued(certificate({ includeCid: true, cid: 'j11.1' }), appointment);

    expect(without).toMatchObject({ content: { includeCid: false, cid: null, note: 'Repouso.', days: 3 } });
    expect(withCid).toMatchObject({ content: { includeCid: true, cid: 'J11.1', note: null } });
  });

  it('starts the leave on the appointment day or up to 30 days later', async () => {
    const appointment = await startedToday();

    const before = await issue(party.doctor, appointment.id, certificate({ startDate: '2026-11-19' }));
    const late = await issue(party.doctor, appointment.id, certificate({ startDate: '2026-12-21' }));

    expect(before.status).toBe(400);
    expect(before.body).toMatchObject({ fields: { 'content.startDate': expect.any(String) as unknown } });
    expect(late.status).toBe(400);
    expect((await issue(party.doctor, appointment.id, certificate({ startDate: '2026-12-20' }))).status).toBe(201);
  });

  it('fills the declaration with the appointment period and keeps it on that day', async () => {
    const appointment = await startedToday();

    const defaulted = (
      await issue(party.doctor, appointment.id, { kind: 'attendance_declaration', content: {} }).expect(201)
    ).body as ClinicalDocument;
    const otherDay = await issue(party.doctor, appointment.id, {
      kind: 'attendance_declaration',
      content: { startsAt: '2026-11-21T11:00:00.000Z', endsAt: '2026-11-21T12:00:00.000Z' },
    });

    expect(defaulted.content).toMatchObject({ startsAt: appointment.startsAt, note: null });
    expect(otherDay.status).toBe(400);
    expect(otherDay.body).toMatchObject({ fields: { 'content.startsAt': expect.any(String) as unknown } });
  });

  it('caps the documents of one appointment', async () => {
    const appointment = await startedToday();
    await context.db.execute(sql`
      insert into clinical_documents (booking_id, doctor_id, patient_id, kind, payload, verification_code, locale, issued_at)
      select b.id, b.doctor_id, b.patient_id, 'attendance_declaration',
        jsonb_build_object('startsAt', b.starts_at, 'endsAt', b.ends_at, 'note', null),
        'DOC-' || upper(lpad(to_hex(n), 6, '0')), 'pt', now()
      from bookings b, generate_series(1, 20) n
      where b.id = ${appointment.id}
    `);

    const response = await issue(party.doctor, appointment.id, prescription);

    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({ code: 'DOCUMENT_LIMIT' });
  });
});

describe('listing and revoking', () => {
  it('lists the documents of the appointment, newest first, with pages', async () => {
    const appointment = await startedToday();
    const first = await issued(prescription, appointment);
    context.clock.advance(60_000);
    const second = await issued(certificate({}), appointment);

    const page = (await listOf(party.doctor, appointment.id, { pageSize: 1 }).expect(200)).body as {
      items: ClinicalDocument[];
      total: number;
    };
    const all = (await listOf(party.doctor, appointment.id).expect(200)).body as { items: ClinicalDocument[] };

    expect(page.total).toBe(2);
    expect(page.items.map(({ id }) => id)).toEqual([second.id]);
    expect(all.items.map(({ id }) => id)).toEqual([second.id, first.id]);
  });

  it('revokes once with the reason and shows it to the patient and on the verification', async () => {
    const document = await issued();

    const response = await revoke(party.doctor, document.id, 'Dose digitada errada.');

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ revokedAt: expect.any(String) as unknown, revokeReason: 'Dose digitada errada.' });
    expect((await revoke(party.doctor, document.id, 'De novo.')).body).toMatchObject({ code: 'ALREADY_REVOKED' });
    expect((await revoke(otherDoctor, document.id, 'Não é meu.')).status).toBe(404);
    expect((await revoke(party.doctor, document.id, '')).status).toBe(400);
    expect((await verify(document.verificationCode).expect(200)).body).toMatchObject({ status: 'revoked' });
    const mine = (
      await request(context.app).get('/api/patient/documents').query({ bookingId: document.bookingId }).set(as(party.patient))
    ).body as { items: ClinicalDocument[] };
    expect(mine.items[0]).toMatchObject({ id: document.id, revokeReason: 'Dose digitada errada.' });
  });

  it('keeps documents immutable in the database', async () => {
    const document = await issued();

    await expect(
      context.db.execute(sql`update clinical_documents set payload = '{"items": []}' where id = ${document.id}`),
    ).rejects.toThrow();
    await expect(context.db.execute(sql`delete from clinical_documents where id = ${document.id}`)).rejects.toThrow();
  });
});

describe('medication list', () => {
  interface Listed {
    id: string;
    name: string;
    instructions: string | null;
    startedOn: string | null;
    status: string;
    stoppedOn: string | null;
    endsOn: string | null;
    source: string;
    confirmedBy: { id: string } | null;
  }

  const medicationsOfPatient = async () => {
    const path = `/api/doctor/patients/${await valueOf<string>(context.db, sql`select id as value from users where email = ${PATIENT_EMAIL}`)}/medications`;
    const listed: Listed[] = [];
    for (let page = 1; ; page++) {
      const response = await request(context.app).get(path).query({ page }).set(as(party.doctor)).expect(200);
      const { items, total } = response.body as { items: Listed[]; total: number };
      listed.push(...items);
      if (items.length === 0 || listed.length >= total) return listed;
    }
  };
  const named = async (name: string) => (await medicationsOfPatient()).filter((item) => item.name.toLowerCase() === name.toLowerCase());
  const prescribing = (items: Record<string, unknown>[], type = 'simple') => ({
    kind: 'prescription',
    content: { type, ...(type === 'special_control' && { patientAddress: 'Rua das Flores, 120, São Paulo/SP' }), items },
  });

  it('adds the prescribed medications as in use, with the dosage and the last day of the treatment', async () => {
    await issued(
      prescribing([
        { medication: 'Cefalexina 500 mg', dosage: '1 cápsula de 6 em 6 horas', days: 7 },
        { medication: 'Losartana 50 mg', dosage: '1 comprimido pela manhã' },
      ]),
    );

    expect(await named('Cefalexina 500 mg')).toEqual([
      expect.objectContaining({
        instructions: '1 cápsula de 6 em 6 horas',
        startedOn: '2026-11-20',
        status: 'in_use',
        endsOn: '2026-11-26',
        source: 'doctor',
        confirmedBy: expect.objectContaining({ id: party.owner.id }) as unknown,
      }),
    ]);
    expect(await named('Losartana 50 mg')).toEqual([expect.objectContaining({ status: 'in_use', endsOn: null })]);
  });

  it('updates the medication already in use instead of repeating it', async () => {
    await request(context.app)
      .post('/api/patient/health/medications')
      .set(as(party.patient))
      .send({ name: 'Omeprazol 20 mg', instructions: 'Quando lembro' })
      .expect(201);

    await issued(prescribing([{ medication: 'OMEPRAZOL 20 mg', dosage: '1 cápsula em jejum', days: 30 }]));

    expect(await named('Omeprazol 20 mg')).toEqual([
      expect.objectContaining({
        name: 'Omeprazol 20 mg',
        instructions: '1 cápsula em jejum',
        endsOn: '2026-12-19',
        source: 'patient',
        confirmedBy: expect.objectContaining({ id: party.owner.id }) as unknown,
      }),
    ]);
  });

  it('stops only the medications the revoked prescription added', async () => {
    await request(context.app)
      .post('/api/patient/health/medications')
      .set(as(party.patient))
      .send({ name: 'Sinvastatina 20 mg' })
      .expect(201);
    const document = await issued(
      prescribing([
        { medication: 'Prednisona 20 mg', dosage: '1 comprimido ao dia', days: 5 },
        { medication: 'Sinvastatina 20 mg', dosage: '1 comprimido à noite' },
      ]),
    );

    await revoke(party.doctor, document.id, 'Troca de medicamento.').expect(200);

    expect(await named('Prednisona 20 mg')).toEqual([expect.objectContaining({ status: 'stopped', stoppedOn: '2026-11-20' })]);
    expect(await named('Sinvastatina 20 mg')).toEqual([expect.objectContaining({ status: 'in_use' })]);
  });

  it('waits for the signature before listing a special control prescription', async () => {
    await issued(prescribing([{ medication: 'Clonazepam 2 mg', dosage: '1 comprimido à noite', days: 30 }], 'special_control'));

    expect(await named('Clonazepam 2 mg')).toEqual([]);
  });

  it('fills the list from prescriptions issued before, keeping the older ones as history and never the revoked ones', async () => {
    const backfill = readFileSync(new URL('../drizzle/0048_medication_prescription_origin.sql', import.meta.url), 'utf8')
      .split('--> statement-breakpoint')
      .map((statement) => statement.trim())
      .find((statement) => statement.startsWith('INSERT INTO "medications"'));
    const older = await issued(prescribing([{ medication: 'Azitromicina 500 mg', dosage: '1 comprimido ao dia', days: 5 }]));
    context.clock.advance(60_000);
    const newer = await issued(
      prescribing([
        { medication: 'azitromicina 500 mg', dosage: '1 comprimido ao dia por 3 dias', days: 3 },
        { medication: 'Loratadina 10 mg', dosage: '1 comprimido à noite' },
      ]),
    );
    const revoked = await issued(prescribing([{ medication: 'Nimesulida 100 mg', dosage: '1 comprimido de 12 em 12 horas' }]));
    await revoke(party.doctor, revoked.id, 'Troca de medicamento.').expect(200);
    await context.db.execute(
      sql`delete from medications where origin_document_id in (${older.id}, ${newer.id}, ${revoked.id})`,
    );

    const backfillAt = (instant: Date) =>
      context.db.execute(sql.raw((backfill ?? '').replaceAll('now()', `'${instant.toISOString()}'::timestamptz`)));
    const clearPrescribed = () =>
      context.db.execute(sql`delete from medications where origin_document_id in (${older.id}, ${newer.id})`);

    await backfillAt(context.clock.now());

    expect(await named('Azitromicina 500 mg')).toEqual([
      expect.objectContaining({
        instructions: '1 comprimido ao dia por 3 dias',
        startedOn: '2026-11-20',
        endsOn: '2026-11-22',
        status: 'in_use',
        source: 'doctor',
      }),
    ]);
    expect(await named('Loratadina 10 mg')).toEqual([expect.objectContaining({ status: 'in_use', endsOn: null })]);
    expect(await named('Nimesulida 100 mg')).toEqual([]);
    expect(await named('Clonazepam 2 mg')).toEqual([]);
    expect(await named('Sinvastatina 20 mg')).toHaveLength(1);

    await clearPrescribed();
    await backfillAt(new Date(context.clock.now().getTime() + 40 * 86_400_000));

    expect(await named('Loratadina 10 mg')).toEqual([
      expect.objectContaining({ status: 'stopped', startedOn: '2026-11-20', stoppedOn: '2026-12-20' }),
    ]);
  });

  it('refuses a treatment length outside 1 to 365 days', async () => {
    const appointment = await startedToday();

    for (const days of [0, 366, 2.5]) {
      const response = await issue(party.doctor, appointment.id, prescribing([{ medication: 'Ibuprofeno', dosage: 'Se dor', days }]));
      expect(response.status).toBe(400);
    }
  });
});

describe('patient documents', () => {
  it('lists only the documents of the patient, filtered by appointment', async () => {
    const appointment = await startedToday();
    const document = await issued(prescription, appointment);

    const filtered = (
      await request(context.app).get('/api/patient/documents').query({ bookingId: appointment.id }).set(as(party.patient)).expect(200)
    ).body as { items: ClinicalDocument[]; total: number };
    const stranger = (await request(context.app).get('/api/patient/documents').set(as(otherPatient)).expect(200)).body as {
      total: number;
    };

    expect(filtered).toMatchObject({ total: 1, items: [{ id: document.id }] });
    expect(stranger.total).toBe(0);
    expect((await request(context.app).get('/api/patient/documents')).status).toBe(401);
  });
});

describe('PDF', () => {
  it('downloads the document as a named pdf for the doctor and the patient and audits it', async () => {
    const document = await issued(certificate({}));

    const doctor = await pdf(party.doctor, `/api/doctor/documents/${document.id}/pdf`);
    const patient = await pdf(party.patient, `/api/patient/documents/${document.id}/pdf`, 'en');

    expect(doctor.status).toBe(200);
    expect(doctor.headers['content-type']).toBe('application/pdf');
    expect(doctor.headers['content-disposition']).toBe(`attachment; filename=atestado-${document.verificationCode}.pdf`);
    expect((doctor.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    expect(patient.headers['content-disposition']).toBe(`attachment; filename=certificate-${document.verificationCode}.pdf`);
    const reads = await context.db.execute<{ total: number }>(
      sql`select count(*)::int as total from audit_logs where action = 'clinical_document.read' and entity_id = ${document.id}`,
    );
    expect(reads.rows[0]?.total).toBe(2);
  });

  it('answers as missing for documents of someone else', async () => {
    const document = await issued();

    expect((await pdf(otherPatient, `/api/patient/documents/${document.id}/pdf`)).status).toBe(404);
    expect((await pdf(otherDoctor, `/api/doctor/documents/${document.id}/pdf`)).status).toBe(404);
  });
});

describe('GET /api/documents/verify/:code', () => {
  it('confirms a valid document with only the masked CPF of the patient, accepting lower case', async () => {
    const document = await issued(certificate({ includeCid: true, cid: 'J11' }));

    const response = await verify(document.verificationCode.toLowerCase());

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      status: 'valid',
      kind: 'certificate',
      issuedOn: '2026-11-20',
      doctor: { fullName: 'Dra. Documentos Teste', council: expect.any(String) as unknown, registryNumber: '700030', registryUf: 'SP' },
      patientCpf: maskCpf(cpfFor(PATIENT_EMAIL)),
      signature: { status: 'pending', intact: null, signedAt: null, certificate: null, environment: null },
    });
    expect(JSON.stringify(response.body)).not.toMatch(/Paula|J11/);
    expect(JSON.stringify(response.body)).not.toContain(cpfFor(PATIENT_EMAIL));
  });

  it('answers 404 for an unknown code and 400 for a malformed one', async () => {
    expect((await verify('DOC-000000')).status).toBe(404);
    expect((await verify('EX-7F3K2Q')).status).toBe(400);
    expect((await verify('DOC-7F3K2Q7')).status).toBe(400);
  });

  async function asOlderDocument(document: ClinicalDocument, code: string) {
    await context.db.execute(sql`alter table clinical_documents disable trigger clinical_documents_revoke_only`);
    await context.db.execute(sql`update clinical_documents set verification_code = ${code} where id = ${document.id}`);
    await context.db.execute(sql`alter table clinical_documents enable trigger clinical_documents_revoke_only`);
  }

  it('issues long codes and still accepts the short codes of older documents', async () => {
    const fresh = await issued();
    const older = await issued();
    await asOlderDocument(older, 'DOC-7K2M4Q');

    expect(fresh.verificationCode).toMatch(LONG_CODE);
    expect((await verify(fresh.verificationCode)).body).toMatchObject({ status: 'valid' });
    expect((await verify('DOC-7K2M4Q')).body).toMatchObject({ status: 'valid' });
  });

  it('limits the failed lookups of short codes across all clients without blocking long codes', async () => {
    const fresh = await issued();
    const older = await issued();
    await asOlderDocument(older, 'DOC-3M9P2R');
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    try {
      const failed: number[] = [];
      for (let guess = 0; guess < 80 && failed.at(-1) !== 429; guess += 1) {
        if (guess % 10 === 0) vi.setSystemTime(Date.now() + MINUTE + 1000);
        failed.push((await verify(`DOC-${String(guess).padStart(6, '0')}`)).status);
      }
      vi.setSystemTime(Date.now() + MINUTE + 1000);

      expect(failed.at(-1)).toBe(429);
      expect(failed.filter((status) => status === 404).length).toBeLessThanOrEqual(60);
      expect((await verify('DOC-3M9P2R')).status).toBe(429);
      expect((await verify(fresh.verificationCode)).status).toBe(200);
      expect((await verify('DOC-0000000000')).status).toBe(404);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('documentLayout', () => {
  const doctor = { fullName: 'Dra. Helena', council: 'CRM', registryNumber: '123', registryUf: 'SP' };
  const base = {
    id: UNKNOWN_ID,
    bookingId: UNKNOWN_ID,
    verificationCode: 'DOC-7F3K2Q',
    locale: 'pt' as const,
    issuedAt: START.toISOString(),
    revokedAt: null,
    revokeReason: null,
    appointmentStartsAt: START.toISOString(),
    doctor,
    signature: { status: 'unsigned' as const, signedAt: null, certificate: null },
  };
  const unsigned: SignatureCheckView = { status: 'unsigned', intact: null, signedAt: null, certificate: null, environment: null };
  const printable = (document: ClinicalDocument, rqe: string | null = null) => ({
    document,
    patientName: 'Paula',
    patientCpf: '52998224725',
    specialty: 'Clínica médica',
    rqe,
    unit: { name: 'Unidade Centro', address: 'Rua A, 1' },
  });
  const certificateOf = (includeCid: boolean): ClinicalDocument => ({
    ...base,
    kind: 'certificate',
    content: { startDate: '2026-11-20', days: 2, includeCid, cid: includeCid ? 'J11' : null, note: 'Repouso absoluto.' },
  });

  it('prints the CID only with consent and keeps the doctor text as written in any language', () => {
    const withCid = documentLayout(printable(certificateOf(true)), unsigned, 'en', 'https://app.test');
    const without = documentLayout(printable(certificateOf(false)), unsigned, 'pt', 'https://app.test');

    expect(withCid.details).toEqual([
      ['ICD', 'J11'],
      ['Notes', 'Repouso absoluto.'],
    ]);
    expect(without.details).toEqual([['Observações', 'Repouso absoluto.']]);
    expect(without.paragraphs[0]).toContain('2 dias');
    expect(without.paragraphs[0]).toContain('Paula');
    expect(withCid.verification).toContain('https://app.test/en/verify?codigo=DOC-7F3K2Q');
    expect(without.verification).toContain('https://app.test/verificar?codigo=DOC-7F3K2Q');
    expect(without.note).toContain('ICP-Brasil');
  });

  it('shows the RQE of the booking specialty next to it only when the doctor has one', () => {
    const withRqe = documentLayout(printable(certificateOf(false), '4521'), unsigned, 'pt', 'https://app.test');
    const without = documentLayout(printable(certificateOf(false)), unsigned, 'pt', 'https://app.test');

    expect(withRqe.header).toContainEqual(['Médico', 'Dra. Helena · CRM 123/SP · Clínica médica · RQE 4521']);
    expect(without.header).toContainEqual(['Médico', 'Dra. Helena · CRM 123/SP · Clínica médica']);
  });

  it('prints the full formatted CPF of the patient and leaves it out when there is none', () => {
    const withCpf = documentLayout(printable(certificateOf(false)), unsigned, 'pt', 'https://app.test');
    const without = documentLayout(
      { ...printable(certificateOf(false)), patientCpf: null },
      unsigned,
      'pt',
      'https://app.test',
    );

    expect(withCpf.header).toContainEqual(['CPF', '529.982.247-25']);
    expect(without.header.map(([label]) => label)).not.toContain('CPF');
  });

  it('prints the doctor text translated for the reader and leaves names, codes and addresses alone', async () => {
    const recording: FreeText[] = [];
    const freeText = {
      translate: (texts: readonly FreeText[]) => {
        recording.push(...texts);
        return Promise.resolve(texts.map((item) => item.text && `[en] ${item.text}`));
      },
    } as unknown as FreeTextTranslator;
    const prescription: ClinicalDocument = {
      ...base,
      kind: 'prescription',
      revokedAt: START.toISOString(),
      revokeReason: 'Erro de digitação.',
      validUntil: null,
      content: {
        type: 'special_control',
        patientAddress: 'Rua das Flores, 100',
        items: [{ medication: 'Clonazepam 2 mg', dosage: 'Um comprimido à noite', instructions: null, quantity: '30 comprimidos' }],
      },
    };

    const [localized] = await localizeDocuments(freeText, [prescription, certificateOf(true)], { names: ['Paula'], locale: 'en' });
    const layout = documentLayout(printable(localized ?? prescription), unsigned, 'en', 'https://app.test');

    expect(layout.blocks[0]?.heading).toBe('1. [en] Clonazepam 2 mg');
    expect(layout.blocks[0]?.pairs).toContainEqual(['Dosage', '[en] Um comprimido à noite']);
    expect(layout.revoked?.[1]).toContain('[en] Erro de digitação.');
    expect(layout.details).toContainEqual(['Address', 'Rua das Flores, 100']);
    expect(recording.map((item) => item.text)).toEqual([
      'Erro de digitação.',
      'Clonazepam 2 mg',
      'Um comprimido à noite',
      '30 comprimidos',
      'Repouso absoluto.',
    ]);
    expect(recording.every((item) => item.protectedTerms?.includes('Paula') && item.protectedTerms.includes('Dra. Helena'))).toBe(true);
  });

  it('marks revoked documents with the reason', () => {
    const layout = documentLayout(
      printable({ ...certificateOf(false), revokedAt: START.toISOString(), revokeReason: 'Erro.' }),
      unsigned,
      'pt',
      'https://app.test',
    );

    expect(layout.revoked?.[0]).toContain('DOCUMENTO REVOGADO');
    expect(layout.revoked?.[1]).toBe('Motivo da revogação: Erro.');
  });

  it('prints two copies, the validity and the seal of a signed special control prescription', () => {
    const special: ClinicalDocument = {
      ...base,
      kind: 'prescription',
      content: {
        type: 'special_control',
        patientAddress: 'Rua das Flores, 120',
        items: [{ medication: 'Clonazepam 2 mg', dosage: '1 comprimido à noite', instructions: null, quantity: '30 comprimidos' }],
      },
      validUntil: '2026-12-19',
    };
    const signed: SignatureCheckView = {
      status: 'valid',
      intact: true,
      signedAt: START.toISOString(),
      certificate: { subject: 'CN=Dra. Teste:CRM 1/SP', issuer: 'AC Demonstração Saúde+', serial: 'a'.repeat(32) },
      environment: 'demonstration',
    };

    const layout = documentLayout(printable(special), signed, 'pt', 'https://app.test');
    const pending = documentLayout(printable(special), { ...unsigned, status: 'pending' }, 'en', 'https://app.test');

    expect(layout.title).toBe('Receita de controle especial');
    expect(layout.copies).toEqual(['1ª via · retenção da farmácia', '2ª via · orientação ao paciente']);
    expect(layout.details).toEqual([
      ['Endereço', 'Rua das Flores, 120'],
      ['Validade', 'até 19/12/2026 (30 dias a partir da emissão)'],
    ]);
    expect(layout.seal?.title).toBe('Assinado digitalmente · ambiente de demonstração');
    expect(layout.seal?.pairs.map(([label]) => label)).toEqual(['Certificado', 'Emissor', 'Assinado em']);
    expect(layout.note).toContain('AC Demonstração Saúde+');
    expect(layout.footer(1, 2)).toContain('assinado digitalmente');
    expect(pending.seal).toBeNull();
    expect(pending.note).toContain('does not carry an ICP-Brasil digital signature');
    expect(documentLayout(printable(certificateOf(false)), unsigned, 'pt', 'https://app.test').copies).toEqual([null]);
  });
});

describe('validUntilOf', () => {
  it('counts the validity from the issue day in São Paulo, even late in the evening', () => {
    const items = [{ medication: 'Amoxicilina', dosage: '8/8 h', instructions: null, quantity: null }];
    const lateEvening = new Date('2026-11-21T01:30:00.000Z');

    expect(validUntilOf({ type: 'antimicrobial', patientAge: 30, patientSex: 'male', items }, lateEvening)).toBe('2026-11-29');
    expect(validUntilOf({ type: 'special_control', patientAddress: 'Rua A, 10', items }, lateEvening)).toBe('2026-12-19');
    expect(validUntilOf({ type: 'simple', items }, lateEvening)).toBeNull();
  });
});
