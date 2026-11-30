import { sql } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createDoctor, setupClinic, type Clinic } from './support/doctors.js';
import { insertExam, offerOf } from './support/exams.js';
import { rowsOf, valueOf } from './support/lab.js';
import { insertAppointment, REPORT_PATIENT } from './support/report-bookings.js';
import { as } from './support/users.js';
import { TranslationService, type Translator } from '@/translation/index.js';

interface Item {
  id: string;
  at: string;
  [key: string]: unknown;
}

const TRANSLATED = expect.stringMatching(/^\[en\] /) as unknown;
const DOCTOR = 'Dra. Registro Linha';
const OTHER = 'Dr. Carlos Mendes';

let context: Clinic;
let patientId: string;
let doctor: { token: string; id: string };
let stranger: { token: string };
let ownVisit: string;
let otherVisit: string;
let fulfilledRequest: string;
let openRequest: string;
let exam: { id: string };
let standalone: { id: string };

const translator: Translator = {
  version: 'care-records-test-1',
  translate: (text, _from, to) => Promise.resolve(`[${to}] ${text}`),
  close: () => Promise.resolve(),
};

async function appointment(startsAt: string, status: string, doctorName: string) {
  const result = await insertAppointment(context.db, startsAt, status, { doctor: doctorName });
  const id = (result as { rows: { id?: string }[] }).rows[0]?.id;
  if (!id) throw new Error('The appointment was not inserted');
  return id;
}

const examTypeOf = (code: string) =>
  valueOf<string>(context.db, sql`select id as value from exam_types where code = ${code}`);

const insertRequest = async (bookingId: string, examTypeId: string, createdAt: string, fulfilled: string | null) =>
  valueOf<string>(
    context.db,
    sql`insert into exam_requests (booking_id, patient_id, exam_type_id, note, note_source_locale, fulfilled_booking_id,
      created_at, updated_at)
    values (${bookingId}, ${patientId}, ${examTypeId}, 'Jejum de 8 horas', 'pt', ${fulfilled}, ${createdAt}::timestamptz,
      ${createdAt}::timestamptz)
    returning id as value`,
  );

beforeAll(async () => {
  context = await setupClinic({ translation: new TranslationService(translator) });
  patientId = await valueOf<string>(context.db, sql`select id as value from users where email = ${REPORT_PATIENT}`);
  const created = await createDoctor(context, 'registro.linha@email.com', DOCTOR, '88801');
  doctor = { token: created.token, id: created.doctor.id };
  stranger = { token: (await createDoctor(context, 'sem.registro@email.com', 'Dr. Sem Registro', '88802')).token };
  otherVisit = await appointment('2026-10-01T13:00:00Z', 'completed', OTHER);
  ownVisit = await appointment('2026-11-10T13:00:00Z', 'completed', DOCTOR);
  await context.db.execute(sql`
    insert into clinical_notes (booking_id, chief_complaint, findings, plan, patient_instructions, source_locale,
      created_at, updated_at)
    values (${ownVisit}, 'Dor no peito', 'Pressão alta', 'Pedir hemograma', 'Beber água', 'pt',
      '2026-11-10T13:30:00Z', '2026-11-10T14:00:00Z')
  `);
  await context.db.execute(sql`
    insert into clinical_notes (booking_id, findings, source_locale, created_at, updated_at)
    values (${otherVisit}, 'Sem alterações', 'pt', '2026-10-01T13:30:00Z', '2026-10-01T13:30:00Z')
  `);
  const hemograma = await offerOf(context, 'Unidade Central', 'hemograma');
  exam = await insertExam(context, {
    patientId,
    ...hemograma,
    startsAt: new Date('2026-11-18T12:00:00.000Z'),
    status: 'confirmed',
  });
  fulfilledRequest = await insertRequest(ownVisit, hemograma.examTypeId, '2026-11-10T13:30:00Z', exam.id);
  openRequest = await insertRequest(ownVisit, await examTypeOf('glicemia'), '2026-11-10T13:32:00Z', null);
  const glicemia = await offerOf(context, 'Unidade Central', 'glicemia');
  standalone = await insertExam(context, { patientId, ...glicemia, startsAt: new Date('2026-12-01T12:00:00.000Z') });
  await insertExam(context, {
    patientId,
    ...glicemia,
    startsAt: new Date('2026-12-02T12:00:00.000Z'),
    status: 'cancelled',
    cancelledAt: new Date('2026-11-20T12:00:00.000Z'),
    cancelledByRole: 'system',
  });
  const certificate = { startDate: '2026-11-10', days: 2, includeCid: false, cid: null, note: null };
  await context.db.execute(sql`
    insert into clinical_documents (booking_id, doctor_id, patient_id, kind, payload, verification_code, locale, issued_at)
    select id, doctor_id, patient_id, 'certificate', ${JSON.stringify(certificate)}::jsonb,
      case when id = ${ownVisit} then 'DOC-ENC0A1' else 'DOC-ENC0A2' end, 'pt', '2026-11-10T13:40:00Z'
    from bookings where id in (${ownVisit}, ${otherVisit})
  `);
  await context.db.execute(sql`
    insert into follow_up_recommendations (booking_id, patient_id, specialty_id, due_on, note, note_source_locale,
      created_at, updated_at)
    select id, patient_id, specialty_id, '2026-12-20', 'Trazer exames', 'pt', '2026-11-10T13:30:00Z',
      '2026-11-10T13:30:00Z'
    from bookings where id = ${ownVisit}
  `);
}, 60_000);

const chart = (section: 'encounters' | 'exams', token: string, query: Record<string, string | number> = {}) =>
  request(context.app).get(`/api/doctor/patients/${patientId}/${section}`).query(query).set(as(token));

const allItems = async (section: 'encounters' | 'exams', token = doctor.token, query: Record<string, string | number> = {}) => {
  const items: Item[] = [];
  let cursor: string | null = null;
  do {
    const page = (await chart(section, token, { limit: 1, ...query, ...(cursor && { cursor }) }).expect(200)).body as {
      items: Item[];
      nextCursor: string | null;
    };
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return items;
};

describe('care records grouped in the patient encounters', () => {
  it('groups the note, the exam requests, the follow-up and the documents of a visit in one encounter', async () => {
    const items = await allItems('encounters');

    expect(items.find((item) => item.id === ownVisit)).toMatchObject({
      own: true,
      restricted: false,
      note: {
        chiefComplaint: 'Dor no peito',
        findings: 'Pressão alta',
        plan: 'Pedir hemograma',
        patientInstructions: 'Beber água',
        updatedAt: '2026-11-10T14:00:00.000Z',
      },
      examRequests: [
        {
          id: fulfilledRequest,
          examType: expect.objectContaining({ name: 'Hemograma', kind: 'lab' }) as unknown,
          note: 'Jejum de 8 horas',
          status: 'scheduled',
          fulfilledExamId: exam.id,
        },
        expect.objectContaining({ id: openRequest, status: 'requested', fulfilledExamId: null }),
      ],
      followUp: {
        specialty: { id: expect.any(String) as unknown, name: expect.any(String) as unknown },
        dueOn: '2026-12-20',
        note: 'Trazer exames',
        status: 'requested',
        fulfilledAppointmentId: null,
      },
      documents: [{ id: expect.any(String) as unknown, kind: 'certificate', issuedAt: '2026-11-10T13:40:00.000Z', revoked: false }],
    });
  });

  it('shows the note of another doctor to a doctor who attended the patient, without the documents', async () => {
    const items = await allItems('encounters');

    expect(items.find((item) => item.id === otherVisit)).toMatchObject({
      own: false,
      restricted: false,
      doctor: expect.objectContaining({ fullName: OTHER }) as unknown,
      note: expect.objectContaining({ findings: 'Sem alterações', chiefComplaint: null }) as unknown,
      documents: [],
    });
  });

  it('translates the free text of every care record on read', async () => {
    await chart('encounters', doctor.token).set('Accept-Language', 'en').expect(200);
    await chart('exams', doctor.token).set('Accept-Language', 'en').expect(200);
    await context.modules.freeText.settled();
    const response = await chart('encounters', doctor.token).set('Accept-Language', 'en').expect(200);
    const items = (response.body as { items: Item[] }).items;

    expect(items.find((item) => item.id === ownVisit)).toMatchObject({
      note: { chiefComplaint: TRANSLATED, findings: TRANSLATED, plan: TRANSLATED, patientInstructions: TRANSLATED },
      examRequests: [{ note: TRANSLATED }, { note: TRANSLATED }],
      followUp: { note: TRANSLATED },
    });
    const exams = (await chart('exams', doctor.token).set('Accept-Language', 'en').expect(200)).body as { items: Item[] };
    expect(exams.items.find((item) => item.id === openRequest)).toMatchObject({ request: { note: TRANSLATED } });
  });

  it('audits each clinical note read through the encounters', async () => {
    await chart('encounters', doctor.token).expect(200);

    const audits = await rowsOf<{ entity_id: string }>(
      context.db,
      sql`select distinct entity_id from audit_logs
        where action = 'clinical_note.read' and entity_type = 'clinical_note' and actor_id = ${doctor.id}`,
    );
    expect(audits.map((row) => row.entity_id).sort()).toEqual([ownVisit, otherVisit].sort());
  });

  it.each([
    ['a pending request', 'pending', 'Dr. Pedido Futuro', '88803', '2026-12-15T13:00:00Z'],
    ['a confirmed visit still to come', 'confirmed', 'Dr. Consulta Futura', '88804', '2026-12-16T13:00:00Z'],
  ])('restricts the care records of other doctors for a doctor linked only by %s', async (_link, status, name, crm, startsAt) => {
    const linked = await createDoctor(context, `${crm}@email.com`, name, crm);
    await appointment(startsAt, status, name);

    const items = await allItems('encounters', linked.token);
    const visit = items.find((item) => item.id === ownVisit);
    const exams = await allItems('exams', linked.token);

    expect(visit).toMatchObject({ restricted: true, note: null, examRequests: [], followUp: null, documents: [] });
    expect(items.find((item) => item.id === otherVisit)).toMatchObject({ restricted: true, note: null });
    expect(JSON.stringify(items)).not.toMatch(/Dor no peito|Jejum|Trazer exames/);
    expect(exams.every((item) => item.request === null)).toBe(true);
    expect(exams.map((item) => item.id)).toEqual([standalone.id, exam.id]);
  });

  it('hides the care records from a doctor without a care link', async () => {
    const response = await chart('encounters', stranger.token).expect(403);

    expect(response.body).toMatchObject({ code: 'FORBIDDEN_NO_LINK' });
    expect(JSON.stringify(response.body)).not.toMatch(/Dor no peito|Jejum/);
  });
});

describe('exam requests and results in the patient exams', () => {
  it('lists requests by progress with the booked exam and the exams booked without a request', async () => {
    const items = await allItems('exams');

    expect(items.map(({ id, progress }) => `${String(progress)}:${id}`)).toEqual([
      `scheduled:${standalone.id}`,
      `requested:${openRequest}`,
      `scheduled:${fulfilledRequest}`,
    ]);
    expect(items[1]).toMatchObject({
      at: '2026-11-10T13:32:00.000Z',
      request: { appointmentId: ownVisit, doctor: { id: doctor.id, fullName: DOCTOR }, own: true, note: 'Jejum de 8 horas' },
      booking: null,
      result: null,
    });
    expect(items[2]).toMatchObject({
      examType: expect.objectContaining({ name: 'Hemograma' }) as unknown,
      booking: { id: exam.id, startsAt: '2026-11-18T12:00:00.000Z', status: 'confirmed' },
      result: null,
    });
    expect(items[0]).toMatchObject({ request: null, booking: { id: standalone.id, status: 'confirmed' } });
  });

  it('filters by progress', async () => {
    const ids = async (status: string) => (await allItems('exams', doctor.token, { status })).map((item) => item.id);

    expect(await ids('requested')).toEqual([openRequest]);
    expect(await ids('scheduled')).toEqual([standalone.id, fulfilledRequest]);
    expect(await ids('resulted')).toEqual([]);
  });
});
