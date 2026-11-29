import { sql } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createDoctor, setupClinic, type Clinic } from './support/doctors.js';
import { insertExam, offerOf } from './support/exams.js';
import { rowsOf, valueOf } from './support/lab.js';
import { insertAppointment, REPORT_PATIENT } from './support/report-bookings.js';
import { as } from './support/users.js';
import { TranslationService, type Translator } from '@/translation/index.js';

interface Entry {
  type: string;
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
    insert into clinical_note_versions (booking_id, version, author_id, chief_complaint, findings, plan,
      patient_instructions, assessment, source_locale, created_at)
    select id, 1, doctor_id, 'Dor no peito', 'Pressão alta', 'Pedir hemograma', 'Beber água', null::text, 'pt',
      '2026-11-10T13:30:00Z'::timestamptz from bookings where id = ${ownVisit}
    union all
    select id, 2, doctor_id, 'Dor no peito', 'Pressão alta', 'Pedir hemograma', 'Beber água', 'Angina estável', 'pt',
      '2026-11-10T14:00:00Z'::timestamptz from bookings where id = ${ownVisit}
    union all
    select id, 1, doctor_id, null, 'Sem alterações', null, null, null, 'pt', '2026-10-01T13:30:00Z'::timestamptz
      from bookings where id = ${otherVisit}
  `);
  await context.db.execute(sql`
    insert into clinical_notes (booking_id, version, created_at, updated_at)
    values (${ownVisit}, 2, '2026-11-10T13:30:00Z', '2026-11-10T14:00:00Z'),
      (${otherVisit}, 1, '2026-10-01T13:30:00Z', '2026-10-01T13:30:00Z')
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
  await context.db.execute(sql`
    insert into follow_up_recommendations (booking_id, patient_id, specialty_id, due_on, note, note_source_locale,
      created_at, updated_at)
    select id, patient_id, specialty_id, '2026-12-20', 'Trazer exames', 'pt', '2026-11-10T13:30:00Z',
      '2026-11-10T13:30:00Z'
    from bookings where id = ${ownVisit}
  `);
}, 60_000);

const timeline = (token: string, query: Record<string, string | number> = {}) =>
  request(context.app).get(`/api/doctor/patients/${patientId}/timeline`).query(query).set(as(token));

const allEntries = async (token = doctor.token, limit = 4) => {
  const entries: Entry[] = [];
  let cursor: string | null = null;
  do {
    const query: Record<string, string | number> = cursor ? { limit, cursor } : { limit };
    const page = (await timeline(token, query).expect(200)).body as { items: Entry[]; nextCursor: string | null };
    entries.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return entries;
};

describe('care records in the patient timeline', () => {
  it('shows clinical notes with every field and the author to a linked doctor', async () => {
    const entries = await allEntries();
    const notes = entries.filter((entry) => entry.type === 'clinical_note');

    expect(notes).toEqual([
      {
        type: 'clinical_note',
        id: ownVisit,
        at: '2026-11-10T13:30:00.000Z',
        appointmentId: ownVisit,
        doctor: { id: doctor.id, fullName: DOCTOR },
        own: true,
        specialty: { id: expect.any(String) as unknown, name: expect.any(String) as unknown },
        chiefComplaint: 'Dor no peito',
        findings: 'Pressão alta',
        plan: 'Pedir hemograma',
        patientInstructions: 'Beber água',
        assessment: 'Angina estável',
        edited: true,
        updatedAt: '2026-11-10T14:00:00.000Z',
      },
      expect.objectContaining({
        id: otherVisit,
        own: false,
        doctor: expect.objectContaining({ fullName: OTHER }) as unknown,
        findings: 'Sem alterações',
        chiefComplaint: null,
      }),
    ]);
  });

  it('shows exam requests with their status and the exam that fulfils them', async () => {
    const entries = await allEntries();

    expect(entries.filter((entry) => entry.type === 'exam_request')).toEqual([
      expect.objectContaining({
        id: openRequest,
        status: 'requested',
        fulfilledExamId: null,
        examType: expect.objectContaining({ kind: 'lab' }) as unknown,
        note: 'Jejum de 8 horas',
      }),
      expect.objectContaining({
        id: fulfilledRequest,
        appointmentId: ownVisit,
        status: 'scheduled',
        fulfilledExamId: exam.id,
        examType: expect.objectContaining({ name: 'Hemograma' }) as unknown,
      }),
    ]);
  });

  it('shows the follow-up recommendation with its due date and status', async () => {
    const entries = await allEntries();

    expect(entries.find((entry) => entry.type === 'follow_up')).toEqual(
      expect.objectContaining({
        id: ownVisit,
        dueOn: '2026-12-20',
        status: 'requested',
        note: 'Trazer exames',
        fulfilledAppointmentId: null,
        own: true,
      }),
    );
  });

  it('keeps the merged order and the cursor across every entry type, even on the same instant', async () => {
    const entries = await allEntries(doctor.token, 1);

    expect(entries.map(({ type, at }) => `${type}@${at}`)).toEqual([
      'exam@2026-11-18T12:00:00.000Z',
      'exam_request@2026-11-10T13:32:00.000Z',
      'clinical_note@2026-11-10T13:30:00.000Z',
      'exam_request@2026-11-10T13:30:00.000Z',
      'follow_up@2026-11-10T13:30:00.000Z',
      'appointment@2026-11-10T13:00:00.000Z',
      'clinical_note@2026-10-01T13:30:00.000Z',
      'appointment@2026-10-01T13:00:00.000Z',
    ]);
  });

  it('translates the free text of every care record on read', async () => {
    const response = await timeline(doctor.token).set('Accept-Language', 'en').expect(200);
    const items = (response.body as { items: Entry[] }).items;

    expect(items.find((entry) => entry.id === ownVisit && entry.type === 'clinical_note')).toMatchObject({
      chiefComplaint: TRANSLATED,
      findings: TRANSLATED,
      plan: TRANSLATED,
      patientInstructions: TRANSLATED,
    });
    expect(items.find((entry) => entry.type === 'exam_request')).toMatchObject({ note: TRANSLATED });
    expect(items.find((entry) => entry.type === 'follow_up')).toMatchObject({ note: TRANSLATED });
  });

  it('audits each clinical note read through the timeline', async () => {
    await timeline(doctor.token).expect(200);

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
  ])('keeps the care records of other doctors from a doctor linked only by %s', async (_link, status, name, crm, startsAt) => {
    const linked = await createDoctor(context, `${crm}@email.com`, name, crm);
    await appointment(startsAt, status, name);

    const types = (await allEntries(linked.token)).map((entry) => entry.type);

    expect(types).toContain('appointment');
    expect(types).not.toContain('clinical_note');
    expect(types).not.toContain('exam_request');
    expect(types).not.toContain('follow_up');
  });

  it('hides the care records from a doctor without a care link', async () => {
    const response = await timeline(stranger.token).expect(403);

    expect(response.body).toMatchObject({ code: 'FORBIDDEN_NO_LINK' });
    expect(JSON.stringify(response.body)).not.toMatch(/Dor no peito|Jejum/);
  });
});
