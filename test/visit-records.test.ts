import { sql } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { agendaHelpers, UNKNOWN_ID, type Attending, type Item } from './support/agenda.js';
import { clinicalNotesOfPatient } from '@/modules/visit-records/visit-records.repository.js';
import { slot } from './support/bookings.js';
import { createDoctor, setupClinic, type Clinic } from './support/doctors.js';
import { offerOf, type Offer } from './support/exams.js';
import { as, HOUR, signUp } from './support/users.js';

const PRIVATE = {
  chiefComplaint: 'Queixa secreta de cefaleia',
  findings: 'Achado secreto de pressão alta',
  plan: 'Conduta secreta de investigar',
};
const INSTRUCTIONS = 'Beber bastante água e evitar sal.';

let context: Clinic;
let party: Attending;
let colleague: Attending;
let stranger: string;
let hemograma: Offer;
let glicemia: Offer;

beforeAll(async () => {
  context = await setupClinic();
  const owner = await createDoctor(context, 'registro.medico@email.com', 'Dra. Registro Teste', '700031');
  const other = await createDoctor(context, 'registro.colega@email.com', 'Dr. Colega Teste', '700032');
  const strangerDoctor = await createDoctor(context, 'registro.estranho@email.com', 'Dr. Estranho Teste', '700033');
  const patient = await signUp(context.app, 'registro.paciente@email.com');
  party = { patient, doctor: owner.token, owner: owner.doctor };
  colleague = { patient, doctor: other.token, owner: other.doctor };
  stranger = strangerDoctor.token;
  hemograma = await offerOf(context, 'Unidade Central', 'hemograma');
  glicemia = await offerOf(context, 'Unidade Central', 'glicemia');
}, 60_000);

const { record, started, book, cancel } = agendaHelpers(() => context);

const visitRecord = (token: string, id: string) =>
  request(context.app).get(`/api/appointments/${id}/record`).set(as(token));
const editNote = (token: string, id: string, body: Record<string, unknown>) =>
  request(context.app).patch(`/api/appointments/${id}/record/note`).set(as(token)).send(body);
const carePlan = (token: string) => request(context.app).get('/api/patient/care-plan').set(as(token));
const detail = (token: string, id: string) => request(context.app).get(`/api/appointments/${id}`).set(as(token));
const bookExam = (token: string, offer: Offer, startsAt: string, examRequestId?: string) =>
  request(context.app)
    .post('/api/exam-bookings')
    .set(as(token))
    .send({ ...offer, startsAt, ...(examRequestId && { examRequestId }) });
const bookFollowUp = (token: string, body: Record<string, unknown>) =>
  request(context.app)
    .post('/api/appointments')
    .set(as(token))
    .send({ doctorId: party.owner.id, specialtyId: party.owner.specialty.id, visitType: 'follow_up', ...body });

const fullRecord = {
  note: { ...PRIVATE, patientInstructions: INSTRUCTIONS },
  examRequests: [] as { examTypeId: string; note?: string }[],
  followUp: { inDays: 30, note: 'Trazer os exames.' },
};

let counter = 0;
async function completed(body: Record<string, unknown> = {}, attending = party): Promise<Item> {
  counter += 1;
  const minutes = 11 * 60 + (counter % 6) * 30;
  const time = `${String(Math.floor(minutes / 60))}:${String(minutes % 60).padStart(2, '0')}`;
  const day = `2026-12-${String(14 + Math.floor(counter / 6)).padStart(2, '0')}`;
  const awaiting = await started(attending, slot(day, time), slot('2026-11-19', time));
  const response = await record(attending.doctor, 'complete', awaiting.id, { startsAt: awaiting.startsAt, ...body });
  expect(response.status).toBe(200);
  return awaiting;
}

const countOf = async (table: string, bookingId: string) =>
  (
    await context.db.execute<{ total: number }>(
      sql`select count(*)::int as total from ${sql.identifier(table)} where booking_id = ${bookingId}`,
    )
  ).rows[0]?.total;

describe('POST /api/appointments/:id/complete with a record', () => {
  it('saves the note, exam requests and follow-up with the completion and notifies the patient', async () => {
    const visit = await completed({
      record: {
        ...fullRecord,
        examRequests: [{ examTypeId: hemograma.examTypeId, note: 'Em jejum.' }, { examTypeId: glicemia.examTypeId }],
      },
    });

    const response = await visitRecord(party.doctor, visit.id).expect(200);

    expect(response.body).toMatchObject({
      note: { ...PRIVATE, patientInstructions: INSTRUCTIONS },
      examRequests: [
        { examType: { id: hemograma.examTypeId }, note: 'Em jejum.', status: 'requested' },
        { examType: { id: glicemia.examTypeId }, note: null, status: 'requested' },
      ],
      followUp: { dueOn: '2026-12-20', note: 'Trazer os exames.', status: 'requested' },
      editableUntil: new Date(context.clock.now().getTime() + 24 * HOUR).toISOString(),
      canEdit: true,
    });
    const notices = await context.db.execute<{ type: string; params: Record<string, unknown> }>(
      sql`select type, params from notifications where booking_id = ${visit.id} and type in ('exam_requested', 'follow_up_suggested') order by type`,
    );
    expect(notices.rows).toEqual([
      { type: 'exam_requested', params: { startsAt: visit.startsAt, count: 2 } },
      { type: 'follow_up_suggested', params: { startsAt: visit.startsAt, dueOn: '2026-12-20' } },
    ]);
  });

  it('rejects an inactive or unknown exam type and keeps the appointment open', async () => {
    const awaiting = await started(party, slot('2026-12-22', '11:00'), slot('2026-11-18', '11:00'));

    const response = await record(party.doctor, 'complete', awaiting.id, {
      startsAt: awaiting.startsAt,
      record: { examRequests: [{ examTypeId: UNKNOWN_ID }] },
    });

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({ code: 'EXAM_TYPE_UNAVAILABLE' });
    expect((await detail(party.doctor, awaiting.id).expect(200)).body).toMatchObject({ status: 'confirmed' });
    expect(await countOf('exam_requests', awaiting.id)).toBe(0);
  });

  it('validates the record shape', async () => {
    const awaiting = await started(party, slot('2026-12-22', '11:30'), slot('2026-11-18', '11:30'));
    const send = (body: Record<string, unknown>) =>
      record(party.doctor, 'complete', awaiting.id, { startsAt: awaiting.startsAt, record: body });

    expect((await send({})).status).toBe(400);
    expect((await send({ note: { plan: '   ' } })).status).toBe(400);
    expect((await send({ followUp: { inDays: 6 } })).status).toBe(400);
    expect((await send({ followUp: { inDays: 366 } })).status).toBe(400);
    expect((await send({ note: { plan: 'x'.repeat(4001) } })).status).toBe(400);
    const twice = [{ examTypeId: hemograma.examTypeId }, { examTypeId: hemograma.examTypeId }];
    expect((await send({ examRequests: twice })).status).toBe(400);
  });
});

describe('GET /api/appointments/:id/record', () => {
  it('opens for the attending doctor and for a doctor who recently saw the patient, read-only', async () => {
    const visit = await completed({ record: { note: { plan: 'Plano do colega' } } });
    await started(colleague, slot('2026-12-23', '11:00'), slot('2026-11-17', '11:00'));

    const forColleague = await visitRecord(colleague.doctor, visit.id).expect(200);

    expect(forColleague.body).toMatchObject({ note: { plan: 'Plano do colega' }, canEdit: false });
    const audits = await context.db.execute<{ actor_type: string }>(
      sql`select actor_type from audit_logs where action = 'clinical_note.read' and entity_id = ${visit.id}`,
    );
    expect(audits.rows).toHaveLength(1);
  });

  it('answers 404 to other doctors and 403 to patients', async () => {
    const visit = await completed({ record: { note: { plan: 'Plano' } } });

    expect((await visitRecord(stranger, visit.id)).status).toBe(404);
    expect((await visitRecord(party.patient, visit.id)).status).toBe(403);
    expect((await visitRecord(party.doctor, UNKNOWN_ID)).status).toBe(404);
  });
});

describe('PATCH /api/appointments/:id/record/note', () => {
  it('creates or changes the note of the attending doctor within 24 hours', async () => {
    const visit = await completed();

    const created = await editNote(party.doctor, visit.id, { chiefComplaint: 'Tosse' }).expect(200);
    const changed = await editNote(party.doctor, visit.id, { findings: 'Pulmões limpos', chiefComplaint: '' }).expect(200);

    expect(created.body).toMatchObject({ note: { chiefComplaint: 'Tosse', findings: null } });
    expect(changed.body).toMatchObject({ note: { chiefComplaint: null, findings: 'Pulmões limpos' }, canEdit: true });
  });

  it('refuses an empty note, other doctors and an open appointment', async () => {
    const visit = await completed({ record: { note: { plan: 'Plano' } } });
    const open = await started(party, slot('2026-12-22', '13:00'), slot('2026-11-18', '13:00'));

    expect((await editNote(party.doctor, visit.id, { plan: '' })).body).toMatchObject({ code: 'NOTE_REQUIRED' });
    expect((await editNote(colleague.doctor, visit.id, { plan: 'Outro' })).status).toBe(404);
    expect((await editNote(party.doctor, open.id, { plan: 'Cedo' })).body).toMatchObject({ code: 'NOTE_LOCKED' });
  });

  it('locks the note 24 hours after completion', async () => {
    const visit = await completed({ record: { note: { plan: 'Plano' } } });
    await context.db.execute(sql`
      update booking_events set created_at = created_at - interval '24 hours'
      where booking_id = ${visit.id} and event_type = 'completed'
    `);

    const response = await editNote(party.doctor, visit.id, { plan: 'Tarde' });

    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({ code: 'NOTE_LOCKED' });
    expect((await visitRecord(party.doctor, visit.id).expect(200)).body).toMatchObject({ canEdit: false });
  });
});

describe('care plan and fulfilment', () => {
  it('lists open requests and links them to new bookings once', async () => {
    const patient = await signUp(context.app, 'registro.plano@email.com');
    const attending = { ...party, patient };
    const visit = await completed(
      { record: { examRequests: [{ examTypeId: hemograma.examTypeId, note: 'Em jejum.' }], followUp: { inDays: 15 } } },
      attending,
    );

    const plan = (await carePlan(patient).expect(200)).body as {
      examRequests: { id: string }[];
      followUps: { id: string }[];
    };
    expect(plan).toMatchObject({
      examRequests: [
        {
          examType: { id: hemograma.examTypeId, kind: 'lab' },
          doctor: { id: party.owner.id },
          requestedAt: visit.startsAt,
          note: 'Em jejum.',
        },
      ],
      followUps: [{ id: visit.id, doctor: { id: party.owner.id }, specialty: { id: party.owner.specialty.id }, dueOn: '2026-12-05' }],
    });
    const requestId = plan.examRequests[0]?.id ?? '';

    expect((await bookExam(patient, glicemia, slot('2026-11-23', '10:00'), requestId)).body).toMatchObject({
      code: 'EXAM_REQUEST_UNAVAILABLE',
    });
    expect((await bookExam(party.patient, hemograma, slot('2026-11-23', '10:00'), requestId)).body).toMatchObject({
      code: 'EXAM_REQUEST_UNAVAILABLE',
    });
    const exam = await bookExam(patient, hemograma, slot('2026-11-23', '10:00'), requestId).expect(201);
    expect((await bookExam(patient, hemograma, slot('2026-11-23', '11:00'), requestId)).body).toMatchObject({
      code: 'EXAM_REQUEST_UNAVAILABLE',
    });
    expect((await carePlan(patient).expect(200)).body).toMatchObject({ examRequests: [] });
    expect((await visitRecord(party.doctor, visit.id).expect(200)).body).toMatchObject({
      examRequests: [{ status: 'scheduled' }],
    });

    const examBody = exam.body as { id: string; startsAt: string };
    await request(context.app)
      .post(`/api/exam-bookings/${examBody.id}/cancel`)
      .set(as(patient))
      .send({ startsAt: examBody.startsAt })
      .expect(200);
    expect((await carePlan(patient).expect(200)).body).toMatchObject({ examRequests: [{ id: requestId }] });

    const followUpId = plan.followUps[0]?.id ?? '';
    expect((await bookFollowUp(patient, { visitType: 'routine', followUpId, startsAt: slot('2026-12-28', '11:00') })).body).toMatchObject({
      code: 'FOLLOW_UP_VISIT_TYPE',
    });
    const followUp = await bookFollowUp(patient, { followUpId, startsAt: slot('2026-12-28', '11:00') }).expect(201);
    expect((await carePlan(patient).expect(200)).body).toMatchObject({ followUps: [] });
    expect((await bookFollowUp(patient, { followUpId, startsAt: slot('2026-12-28', '12:00') })).body).toMatchObject({
      code: 'FOLLOW_UP_UNAVAILABLE',
    });
    await cancel(patient, (followUp.body as Item).id, (followUp.body as Item).startsAt);
    expect((await carePlan(patient).expect(200)).body).toMatchObject({ followUps: [{ id: followUpId }] });
  });
});

describe('privacy of the clinical note', () => {
  it('shows only the instructions on patient routes', async () => {
    const visit = await completed({ record: fullRecord });
    const patientRoutes = [
      `/api/appointments/${visit.id}`,
      '/api/patient/care-plan',
      '/api/patient/home',
      '/api/patient/bookings',
      '/api/notifications?role=patient',
    ];

    for (const route of patientRoutes) {
      const response = await request(context.app).get(route).set(as(party.patient)).expect(200);
      const text = JSON.stringify(response.body);
      for (const secret of Object.values(PRIVATE)) expect(text).not.toContain(secret);
    }
    expect((await detail(party.patient, visit.id).expect(200)).body).toMatchObject({ patientInstructions: INSTRUCTIONS });
  });

  it('answers patientInstructions null without a note', async () => {
    const open = await book(party.patient, party.owner, slot('2026-12-29', '11:00'));
    expect((await detail(party.patient, open.id).expect(200)).body).toMatchObject({ patientInstructions: null });
  });
});

describe('linked bookings that do not happen', () => {
  it('reopens a follow-up whose appointment expired and shows done once it happens', async () => {
    const patient = await signUp(context.app, 'registro.expira@email.com');
    const attending = { ...party, patient };
    const visit = await completed({ record: { followUp: { inDays: 30 } } }, attending);
    const booked = await bookFollowUp(patient, { followUpId: visit.id, startsAt: slot('2026-12-30', '11:00') }).expect(201);
    const followUp = booked.body as Item;
    expect((await carePlan(patient).expect(200)).body).toMatchObject({ followUps: [] });

    await context.db.execute(sql`update bookings set status = 'expired' where id = ${followUp.id}`);
    expect((await carePlan(patient).expect(200)).body).toMatchObject({ followUps: [{ id: visit.id }] });

    await context.db.execute(sql`update bookings set status = 'completed' where id = ${followUp.id}`);
    expect((await visitRecord(party.doctor, visit.id).expect(200)).body).toMatchObject({
      followUp: { status: 'done' },
    });
  });
});

describe('clinicalNotesOfPatient', () => {
  it('reads the notes of a patient only for a doctor who recently saw the patient', async () => {
    const patient = await signUp(context.app, 'registro.historico@email.com');
    const attending = { ...party, patient };
    const visit = await completed({ record: { note: { plan: 'Plano do histórico' } } }, attending);
    const patientId = (
      await context.db.execute<{ patient_id: string }>(sql`select patient_id from bookings where id = ${visit.id}`)
    ).rows[0]?.patient_id ?? '';
    const read = (doctorId: string) =>
      clinicalNotesOfPatient(
        context.db,
        { doctorId, patientId, now: context.clock.now(), locale: 'pt' },
        { page: 1, pageSize: 10 },
      );

    expect(await read(party.owner.id)).toMatchObject({ total: 1, items: [{ bookingId: visit.id, plan: 'Plano do histórico' }] });
    expect(await read(colleague.owner.id)).toBeUndefined();
  });
});
