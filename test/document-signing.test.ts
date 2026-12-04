import { sql } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import type { ClinicalDocument } from '@/modules/clinical-documents/clinical-documents.model.js';
import type { SignatureInput, SignatureRequests } from '@/modules/document-signing/document-signing.model.js';
import { DemoCertificateAuthority, ed25519PrivateKey, newDemoCa } from '@/sign-simulator/provider.js';
import { agendaHelpers, type Attending } from './support/agenda.js';
import { binary } from './support/binary.js';
import { slot } from './support/bookings.js';
import { createDoctor, setupClinic, type Clinic } from './support/doctors.js';
import { createLabKey, createSignatureKey, rowsOf, valueOf } from './support/lab.js';
import { as, createAdmin, signUp, START } from './support/users.js';

const ca = newDemoCa();
const authority = new DemoCertificateAuthority(ed25519PrivateKey(ca.privateKey) ?? fail());
const rogue = new DemoCertificateAuthority(ed25519PrivateKey(newDemoCa().privateKey) ?? fail());

function fail(): never {
  throw new Error('Invalid test key');
}

let context: Clinic;
let party: Attending;
let signatureKey: string;
let labKey: string;

beforeAll(async () => {
  context = await setupClinic({ signatureCaKeys: [ca.publicKey] });
  const admin = await createAdmin(context, 'admin.assinatura@email.com');
  const created = await createDoctor(context, 'assinatura.medico@email.com', 'Dra. Assinatura Teste', '700040');
  party = { patient: await signUp(context.app, 'assinatura.paciente@email.com', 'Paula Assinatura'), doctor: created.token, owner: created.doctor };
  signatureKey = await createSignatureKey(context.app, admin);
  labKey = await createLabKey(context.app, admin);
}, 60_000);

const { started } = agendaHelpers(() => context);
let taken = 0;
const startedToday = () => {
  const index = taken++;
  const minutes = 11 * 60 + (index % 8) * 30;
  const time = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  const day = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17'][Math.floor(index / 8)] ?? '2026-12-18';
  return started(party, slot(day, time), new Date(START.getTime() - (index + 1) * 30 * 60_000).toISOString());
};

const certificate = { kind: 'certificate', content: { startDate: '2026-11-20', days: 2, includeCid: false } };
const prescription = (content: Record<string, unknown> = {}) => ({
  kind: 'prescription',
  content: { items: [{ medication: 'Amoxicilina 500 mg', dosage: '1 cápsula de 8 em 8 horas' }], ...content },
});

const issue = async (body: Record<string, unknown>) => {
  const appointment = await startedToday();
  return request(context.app).post(`/api/doctor/appointments/${appointment.id}/documents`).set(as(party.doctor)).send(body);
};
const issued = async (body: Record<string, unknown>) => (await issue(body)).body as ClinicalDocument;
const queue = (key = signatureKey) => request(context.app).get('/api/integrations/signature/requests').set('X-Api-Key', key);
const submit = (body: SignatureInput | Record<string, unknown>, key = signatureKey) =>
  request(context.app).post('/api/integrations/signature/signatures').set('X-Api-Key', key).send(body);
const verify = (code: string) => request(context.app).get(`/api/documents/verify/${code}`);
const pdf = (token: string, path: string) => request(context.app).get(path).set(as(token)).buffer(true).parse(binary);
const rows = <T>(query: ReturnType<typeof sql>) => rowsOf<T>(context.db, query);

async function requestFor(documentId: string): Promise<SignatureRequests[number]> {
  const pending = (await queue().expect(200)).body as SignatureRequests;
  const found = pending.find((entry) => entry.documentId === documentId);
  if (!found) throw new Error('No pending request');
  return found;
}

async function tamper(documentId: string, payload: string) {
  await context.db.execute(sql`alter table clinical_documents disable trigger clinical_documents_revoke_only`);
  await context.db.execute(sql`update clinical_documents set payload = ${payload}::jsonb where id = ${documentId}`);
  await context.db.execute(sql`alter table clinical_documents enable trigger clinical_documents_revoke_only`);
}

describe('signature requests', () => {
  it('queues certificates and prescriptions with the digest and the signer, never the patient', async () => {
    const document = await issued(certificate);
    const declaration = await issued({ kind: 'attendance_declaration', content: {} });

    expect(document.signature).toEqual({ status: 'pending', signedAt: null, certificate: null });
    expect(declaration.signature).toEqual({ status: 'unsigned', signedAt: null, certificate: null });
    const entry = await requestFor(document.id);
    expect(entry).toEqual({
      documentId: document.id,
      kind: 'certificate',
      digest: expect.stringMatching(/^[0-9a-f]{64}$/) as string,
      digestAlgorithm: 'SHA-256',
      requestedAt: START.toISOString(),
      signer: { fullName: 'Dra. Assinatura Teste', council: 'CRM', registryNumber: '700040', registryUf: 'SP' },
    });
    expect(JSON.stringify(entry)).not.toContain('Paula');
    const pending = (await queue().expect(200)).body as SignatureRequests;
    expect(pending.map((item) => item.documentId)).not.toContain(declaration.id);
  });

  it('honours the limit, pages after a document and refuses keys without the signature scope', async () => {
    await issued(certificate);
    await issued(certificate);

    const [first] = (await queue().query({ limit: 1 }).expect(200)).body as SignatureRequests;
    const rest = (await queue().query({ after: first?.documentId }).expect(200)).body as SignatureRequests;
    expect(rest.map((item) => item.documentId)).not.toContain(first?.documentId);
    expect(rest.length).toBeGreaterThan(0);
    expect((await queue().query({ limit: 51 })).status).toBe(400);
    expect((await queue(labKey)).status).toBe(401);
    expect((await queue('')).status).toBe(401);
    const lab = await request(context.app)
      .get('/api/integrations/lab/worklist')
      .query({ date: '2026-11-20' })
      .set('X-Api-Key', signatureKey);
    expect(lab.status).toBe(401);
  });
});

describe('POST /api/integrations/signature/signatures', () => {
  it('accepts a valid signature once, records it and keeps it idempotent', async () => {
    const document = await issued(prescription());
    const signature = authority.sign(await requestFor(document.id), START);

    const response = await submit(signature);

    expect(response.status).toBe(201);
    expect(response.body).toEqual({ documentId: document.id, outcome: 'signed' });
    expect((await submit(signature)).body).toEqual({ documentId: document.id, outcome: 'unchanged' });
    const again = authority.sign(await requestFor((await issued(certificate)).id), START);
    expect((await submit({ ...again, documentId: document.id })).body).toMatchObject({ code: 'ALREADY_SIGNED' });
    const audit = await rows<{ actor_type: string; metadata: Record<string, unknown> }>(
      sql`select actor_type, metadata from audit_logs where action = 'clinical_document.signed' and entity_id = ${document.id}`,
    );
    expect(audit).toEqual([
      { actor_type: 'integration', metadata: { bookingId: document.bookingId, kind: 'prescription', serial: expect.any(String) as string } },
    ]);
    const list = await request(context.app)
      .get(`/api/doctor/appointments/${document.bookingId}/documents`)
      .set(as(party.doctor))
      .expect(200);
    expect((list.body as { items: ClinicalDocument[] }).items[0]?.signature).toEqual({
      status: 'signed',
      signedAt: START.toISOString(),
      certificate: {
        subject: 'CN=Dra. Assinatura Teste:CRM 700040/SP, OU=Certificado de demonstração, O=ICP-Brasil (demonstração), C=BR',
        issuer: 'AC Demonstração Saúde+',
        serial: expect.stringMatching(/^[0-9a-f]{32}$/) as string,
      },
    });
    expect((await queue().expect(200)).body).not.toContainEqual(expect.objectContaining({ documentId: document.id }));
  });

  it('refuses certificates from another CA, for another doctor or out of time', async () => {
    const document = await issued(certificate);
    const entry = await requestFor(document.id);

    expect((await submit(rogue.sign(entry, START))).body).toMatchObject({ code: 'INVALID_CERTIFICATE' });
    const impostor = authority.sign({ ...entry, signer: { ...entry.signer, registryNumber: '700041' } }, START);
    expect((await submit(impostor)).body).toMatchObject({ code: 'SIGNER_MISMATCH' });
    const future = authority.sign(entry, new Date(START.getTime() + 10 * 60_000));
    expect((await submit(future)).body).toMatchObject({ code: 'SIGNED_AT_OUT_OF_RANGE' });
    const valid = authority.sign(entry, START);
    const forged = valid.certificate.at(-3) === 'A' ? 'B' : 'A';
    const tampered = `${valid.certificate.slice(0, -3)}${forged}${valid.certificate.slice(-2)}`;
    expect((await submit({ ...valid, certificate: tampered })).body).toMatchObject({
      code: 'INVALID_CERTIFICATE',
    });
    expect((await submit({ ...valid, signature: 'x' })).status).toBe(400);
    expect((await submit({ ...valid, extra: true })).status).toBe(400);
  });

  it('refuses a signature made over another digest', async () => {
    const first = await requestFor((await issued(certificate)).id);
    const second = await requestFor((await issued(certificate)).id);
    const borrowed = authority.sign(first, START);
    const genuine = authority.sign(second, START);

    expect((await submit({ ...borrowed, documentId: second.documentId })).body).toMatchObject({ code: 'INVALID_CERTIFICATE' });
    const response = await submit({ ...genuine, signature: borrowed.signature });

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({ code: 'INVALID_SIGNATURE' });
  });

  it('refuses unknown, revoked and altered documents', async () => {
    const entry = await requestFor((await issued(certificate)).id);
    expect((await submit({ ...authority.sign(entry, START), documentId: '01890000-0000-7000-8000-000000000000' })).status).toBe(404);

    await request(context.app)
      .post(`/api/doctor/documents/${entry.documentId}/revoke`)
      .set(as(party.doctor))
      .send({ reason: 'Erro de digitação.' })
      .expect(200);
    expect((await submit(authority.sign(entry, START))).body).toMatchObject({ code: 'DOCUMENT_REVOKED' });
    expect((await queue().expect(200)).body).not.toContainEqual(expect.objectContaining({ documentId: entry.documentId }));

    const altered = await requestFor((await issued(certificate)).id);
    await tamper(altered.documentId, '{"startDate":"2026-11-20","days":30,"includeCid":false,"cid":null,"note":null}');
    expect((await submit(authority.sign(altered, START))).body).toMatchObject({ code: 'DOCUMENT_ALTERED' });
  });

});

describe('verification', () => {
  it('confirms a valid signature and flags tampering', async () => {
    const document = await issued(certificate);
    await submit(authority.sign(await requestFor(document.id), START)).expect(201);

    const valid = await verify(document.verificationCode).expect(200);
    expect(valid.body).toMatchObject({
      status: 'valid',
      signature: { status: 'valid', intact: true, signedAt: START.toISOString(), environment: 'demonstration' },
    });

    await tamper(document.id, '{"startDate":"2026-11-21","days":2,"includeCid":false,"cid":null,"note":null}');
    const altered = await verify(document.verificationCode).expect(200);
    expect(altered.body).toMatchObject({ signature: { status: 'invalid', intact: false } });
  });

  it('reports pending, unsigned and cancelled documents', async () => {
    const pending = await issued(certificate);
    const declaration = await issued({ kind: 'attendance_declaration', content: {} });

    expect((await verify(pending.verificationCode)).body).toMatchObject({
      signature: { status: 'pending', intact: null, certificate: null, environment: null },
    });
    expect((await verify(declaration.verificationCode)).body).toMatchObject({ signature: { status: 'unsigned' } });
    await request(context.app)
      .post(`/api/doctor/documents/${pending.id}/revoke`)
      .set(as(party.doctor))
      .send({ reason: 'Emitido por engano.' })
      .expect(200);
    expect((await verify(pending.verificationCode)).body).toMatchObject({
      status: 'revoked',
      signature: { status: 'cancelled' },
    });
  });
});

describe('prescription types', () => {
  it('requires the fields of each type and refuses the others', async () => {
    expect((await issue(prescription({ type: 'antimicrobial' }))).body).toMatchObject({
      fields: { 'content.patientAge': expect.any(String) as string, 'content.patientSex': expect.any(String) as string },
    });
    expect((await issue(prescription({ type: 'special_control' }))).body).toMatchObject({
      fields: { 'content.patientAddress': expect.any(String) as string },
    });
    expect((await issue(prescription({ patientAge: 30 }))).body).toMatchObject({
      fields: { 'content.patientAge': expect.any(String) as string },
    });
    expect((await issue(prescription({ type: 'antimicrobial', patientAge: 131, patientSex: 'female' }))).status).toBe(400);
    expect((await issue(prescription({ type: 'other' }))).status).toBe(400);
  });

  it('stores the type, keeps old clients on simple and shows the validity', async () => {
    const simple = await issued(prescription());
    const antimicrobial = await issued(prescription({ type: 'antimicrobial', patientAge: 34, patientSex: 'female' }));
    const special = await issued(prescription({ type: 'special_control', patientAddress: 'Rua das Flores, 120, São Paulo/SP' }));

    expect(simple).toMatchObject({ content: { type: 'simple' }, validUntil: null });
    expect(antimicrobial).toMatchObject({
      content: { type: 'antimicrobial', patientAge: 34, patientSex: 'female' },
      validUntil: '2026-11-29',
    });
    expect(special).toMatchObject({ content: { type: 'special_control', patientAddress: 'Rua das Flores, 120, São Paulo/SP' }, validUntil: '2026-12-19' });
    expect(await requestFor(special.id)).not.toHaveProperty('prescriptionType');
  });

  it('holds a special control prescription from the patient until it is signed', async () => {
    const special = await issued(prescription({ type: 'special_control', patientAddress: 'Rua das Flores, 120, São Paulo/SP' }));
    const notices = () =>
      rows<{ type: string }>(sql`select type from notifications where booking_id = ${special.bookingId} and audience_role = 'patient' and type = 'document_issued'`);

    expect(await notices()).toEqual([]);
    const patientList = async () =>
      ((await request(context.app).get('/api/patient/documents').query({ bookingId: special.bookingId }).set(as(party.patient)).expect(200))
        .body as { items: ClinicalDocument[] }).items[0];
    expect((await patientList())?.content).toEqual({ type: 'special_control', items: [] });
    const held = await pdf(party.patient, `/api/patient/documents/${special.id}/pdf`);
    expect(held.status).toBe(409);
    expect((await pdf(party.doctor, `/api/doctor/documents/${special.id}/pdf`)).status).toBe(200);

    await submit(authority.sign(await requestFor(special.id), START)).expect(201);

    expect(await notices()).toEqual([{ type: 'document_issued' }]);
    expect((await patientList())?.content).toMatchObject({ patientAddress: 'Rua das Flores, 120, São Paulo/SP' });
    const delivered = await pdf(party.patient, `/api/patient/documents/${special.id}/pdf`);
    expect(delivered.status).toBe(200);
    expect((delivered.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('keeps unreleased special control prescriptions out of the data export of the patient', async () => {
    const address = 'Rua das Flores, 120, São Paulo/SP';
    const items = [{ medication: 'Diazepam 10 mg', dosage: '1 comprimido à noite', days: 30 }];
    const special = () => issued(prescription({ type: 'special_control', patientAddress: address, items }));
    const pending = await special();
    const revoked = await special();
    const signed = await special();
    const simple = await issued(prescription({ items }));
    await request(context.app)
      .post(`/api/doctor/documents/${revoked.id}/revoke`)
      .set(as(party.doctor))
      .send({ reason: 'Emitida por engano' })
      .expect(200);
    await submit(authority.sign(await requestFor(signed.id), START)).expect(201);

    const exported = (await request(context.app).get('/api/me/data-export').set(as(party.patient)).expect(200)).body as {
      clinicalDocuments: { id: string; payload: Record<string, unknown> }[];
    };

    const payloadOf = (id: string) => exported.clinicalDocuments.find((document) => document.id === id)?.payload;
    expect(payloadOf(pending.id)).toEqual({ type: 'special_control', items: [] });
    expect(payloadOf(revoked.id)).toEqual({ type: 'special_control', items: [] });
    expect(payloadOf(signed.id)).toMatchObject({ type: 'special_control', patientAddress: address, items });
    expect(payloadOf(simple.id)).toMatchObject({ type: 'simple', items });
    expect(exported.clinicalDocuments.every((document) => !('record' in document))).toBe(true);
  });

  it('adds a special control prescription to the medication list only once it is signed', async () => {
    const special = await issued(
      prescription({
        type: 'special_control',
        patientAddress: 'Rua das Flores, 120, São Paulo/SP',
        items: [{ medication: 'Metilfenidato 10 mg', dosage: '1 comprimido pela manhã', days: 30 }],
      }),
    );
    const listed = async () => {
      const response = await request(context.app)
        .get(`/api/doctor/patients/${await valueOf<string>(context.db, sql`select id as value from users where email = ${'assinatura.paciente@email.com'}`)}/medications`)
        .query({ status: 'in_use' })
        .set(as(party.doctor))
        .expect(200);
      const { items } = response.body as { items: { name: string; status: string; endsOn: string | null }[] };
      return items.filter((item) => item.name === 'Metilfenidato 10 mg');
    };

    expect(await listed()).toEqual([]);

    await submit(authority.sign(await requestFor(special.id), START)).expect(201);

    expect(await listed()).toEqual([expect.objectContaining({ status: 'in_use', endsOn: '2026-12-19' })]);
  });
});

describe('without the CA configured', () => {
  it('refuses signatures with 503 so documents stay pending', async () => {
    const bare = await setupClinic();
    const key = await createSignatureKey(bare.app, await createAdmin(bare, 'admin.sem.ac@email.com'));
    const signature = authority.sign(await requestFor((await issued(certificate)).id), START);

    const response = await request(bare.app)
      .post('/api/integrations/signature/signatures')
      .set('X-Api-Key', key)
      .send(signature);

    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({ code: 'SIGNING_NOT_CONFIGURED' });
  }, 60_000);
});
