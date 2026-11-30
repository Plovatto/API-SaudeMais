import { sql } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { maskCpf } from '@/lib/cpf.js';
import { UNKNOWN_ID } from './support/agenda.js';
import { createDoctor, setupClinic, type Clinic } from './support/doctors.js';
import { insertExam, offerOf } from './support/exams.js';
import { createLabKey, ISSUED_AT, publishResult, rowsOf, valueOf } from './support/lab.js';
import { insertAppointment, REPORT_PATIENT } from './support/report-bookings.js';
import { as, cpfFor, createAdmin } from './support/users.js';

interface Item {
  id: string;
  at: string;
  [key: string]: unknown;
}

interface EncounterPage {
  items: (Item & { kind: string })[];
  nextCursor: string | null;
}

interface ExamPage {
  items: Item[];
  nextCursor: string | null;
}

const DOCTOR = 'Dra. Helena Linha';
const OTHER = 'Dr. Carlos Mendes';

let context: Clinic;
let patientId: string;
let doctor: { token: string; id: string };
let stranger: { token: string; id: string };
let lapsed: { token: string; id: string };
let ownVisit: string;
let ownCancelled: string;
let otherVisit: string;
let otherCancelled: string;
let upcoming: string;
let exam: { id: string; code: string };

async function appointment(startsAt: string, status: string, extra: Parameters<typeof insertAppointment>[3] = {}) {
  const result = await insertAppointment(context.db, startsAt, status, extra);
  const id = (result as { rows: { id?: string }[] }).rows[0]?.id;
  if (!id) throw new Error('The appointment was not inserted');
  return id;
}

const recordMetrics = (bookingId: string, recordedAt: string, values: { systolic?: number; diastolic?: number; kg?: string }) =>
  context.db.execute(sql`
    insert into health_metrics (booking_id, systolic, diastolic, weight_kg, recorded_at)
    values (${bookingId}, ${values.systolic ?? null}, ${values.diastolic ?? null}, ${values.kg ?? null},
      ${recordedAt}::timestamptz)
  `);

async function doctorAccount(email: string, fullName: string, registry: string) {
  const { token, doctor: profile } = await createDoctor(context, email, fullName, registry);
  return { token, id: profile.id };
}

beforeAll(async () => {
  context = await setupClinic();
  patientId = await valueOf<string>(context.db, sql`select id as value from users where email = ${REPORT_PATIENT}`);
  await context.db.execute(sql`update users set birth_date = '1990-11-21' where id = ${patientId}`);
  doctor = await doctorAccount('helena.linha@email.com', DOCTOR, '66601');
  stranger = await doctorAccount('sem.vinculo@email.com', 'Dr. Sem Vínculo', '66602');
  lapsed = await doctorAccount('vinculo.antigo@email.com', 'Dra. Vínculo Antigo', '66603');
  otherVisit = await appointment('2026-10-01T13:00:00Z', 'completed', { doctor: OTHER });
  otherCancelled = await appointment('2026-10-05T13:00:00Z', 'cancelled', { doctor: OTHER, role: 'doctor' });
  ownVisit = await appointment('2026-11-10T13:00:00Z', 'completed', { doctor: DOCTOR });
  ownCancelled = await appointment('2026-11-12T13:00:00Z', 'cancelled', { doctor: DOCTOR, role: 'doctor' });
  await appointment('2026-11-14T13:00:00Z', 'no_show', { doctor: OTHER });
  upcoming = await appointment('2026-11-25T13:00:00Z', 'confirmed', { doctor: DOCTOR });
  await context.db.execute(
    sql`update bookings set attendance_confirmed_at = '2026-11-19T10:00:00Z' where id = ${upcoming}`,
  );
  await appointment('2026-09-01T13:00:00Z', 'completed', { doctor: 'Dra. Vínculo Antigo' });
  await appointment('2026-11-26T13:00:00Z', 'cancelled', { doctor: 'Dra. Vínculo Antigo', role: 'patient' });
  await recordMetrics(otherVisit, '2026-10-01T13:20:00Z', { systolic: 130, diastolic: 85, kg: '74.50' });
  await recordMetrics(ownVisit, '2026-11-10T13:20:00Z', { systolic: 121, diastolic: 79 });
  const hemograma = await offerOf(context, 'Unidade Central', 'hemograma');
  exam = await insertExam(context, {
    patientId,
    ...hemograma,
    startsAt: new Date('2026-11-18T12:00:00.000Z'),
    status: 'completed',
  });
  const admin = await createAdmin(context, 'admin.prontuario@email.com');
  const lab = await createLabKey(context.app, admin);
  await publishResult(context.app, lab, {
    externalId: `LAB-${exam.code}`,
    examCode: exam.code,
    status: 'final',
    issuedAt: ISSUED_AT,
    items: [{ name: 'Hemoglobina', value: 13.8, unit: 'g/dL', referenceRange: '12,0 a 16,0', flag: 'normal' }],
  }).expect(201);
}, 60_000);

const summary = (token: string, id = patientId) =>
  request(context.app).get(`/api/doctor/patients/${id}/summary`).set(as(token));

const encounters = (token: string, query: Record<string, string | number> = {}, id = patientId) =>
  request(context.app).get(`/api/doctor/patients/${id}/encounters`).query(query).set(as(token));

const exams = (token: string, query: Record<string, string | number> = {}, id = patientId) =>
  request(context.app).get(`/api/doctor/patients/${id}/exams`).query(query).set(as(token));

describe('GET /api/doctor/patients/:patientId/summary', () => {
  it('counts a confirmed visit whose time has passed as awaiting the record, apart from the upcoming ones', async () => {
    const started = await appointment('2026-11-20T11:30:00Z', 'confirmed', { doctor: DOCTOR });
    try {
      const response = await summary(doctor.token).expect(200);

      expect(response.body).toMatchObject({ counts: { completed: 3, noShow: 1, upcoming: 1, awaitingRecord: 1 } });
    } finally {
      await context.db.execute(sql`delete from bookings where id = ${started}`);
    }
  });

  it('shows the patient, the counts, the latest metrics and the series to a doctor with a care link', async () => {
    const response = await summary(doctor.token).expect(200);

    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toEqual({
      patient: {
        id: patientId,
        fullName: 'Ana Maria Silva',
        age: 35,
        sex: 'female',
        cpf: maskCpf(cpfFor(REPORT_PATIENT)),
        phone: '+5511987654321',
        email: REPORT_PATIENT,
      },
      counts: { completed: 3, noShow: 1, upcoming: 1, awaitingRecord: 0 },
      metrics: {
        bloodPressure: { systolic: 121, diastolic: 79, recordedAt: '2026-11-10T13:20:00.000Z' },
        weight: { kg: 74.5, recordedAt: '2026-10-01T13:20:00.000Z' },
      },
      series: {
        bloodPressure: [
          { systolic: 130, diastolic: 85, recordedAt: '2026-10-01T13:20:00.000Z' },
          { systolic: 121, diastolic: 79, recordedAt: '2026-11-10T13:20:00.000Z' },
        ],
        weight: [{ kg: 74.5, recordedAt: '2026-10-01T13:20:00.000Z' }],
      },
    });
  });

  it('audits the read without health data', async () => {
    await summary(doctor.token).expect(200);

    const audits = await rowsOf<{ entity_type: string; entity_id: string; metadata: object }>(
      context.db,
      sql`select entity_type, entity_id, metadata from audit_logs
        where action = 'patient_chart.read' and actor_id = ${doctor.id} order by id desc limit 1`,
    );
    expect(audits).toEqual([{ entity_type: 'user', entity_id: patientId, metadata: { section: 'summary' } }]);
  });

  it('answers 403 without revealing the patient to a doctor with no care link', async () => {
    const unlinked = await summary(stranger.token).expect(403);
    const unknown = await summary(stranger.token, UNKNOWN_ID).expect(403);

    expect(unlinked.body).toMatchObject({ code: 'FORBIDDEN_NO_LINK' });
    expect(unknown.body).toEqual(unlinked.body);
    expect(JSON.stringify(unlinked.body)).not.toContain('Ana');
  });

  it('answers 403 when the only links are old or cancelled', async () => {
    expect((await summary(lapsed.token).expect(403)).body).toMatchObject({ code: 'FORBIDDEN_NO_LINK' });
  });

  it('accepts a pending request that has not started as a care link', async () => {
    const id = await appointment('2026-11-27T13:00:00Z', 'pending', { doctor: 'Dr. Sem Vínculo' });

    await summary(stranger.token).expect(200);
    await context.db.execute(sql`delete from bookings where id = ${id}`);
  });

  it('refuses patients and invalid ids', async () => {
    expect((await summary(context.patient).expect(403)).body).toMatchObject({ code: 'FORBIDDEN' });
    await summary(doctor.token, 'abc').expect(400);
  });
});

describe('GET /api/doctor/patients/:patientId/encounters', () => {
  it('lists one item per appointment and exam, newest first', async () => {
    const response = await encounters(doctor.token).expect(200);
    const body = response.body as EncounterPage;

    expect(response.headers['cache-control']).toBe('no-store');
    expect(body.items.map(({ kind, at }) => `${kind}@${at}`)).toEqual([
      'appointment@2026-11-26T13:00:00.000Z',
      'appointment@2026-11-25T13:00:00.000Z',
      'exam@2026-11-18T12:00:00.000Z',
      'appointment@2026-11-14T13:00:00.000Z',
      'appointment@2026-11-12T13:00:00.000Z',
      'appointment@2026-11-10T13:00:00.000Z',
      'appointment@2026-10-05T13:00:00.000Z',
      'appointment@2026-10-01T13:00:00.000Z',
      'appointment@2026-09-01T13:00:00.000Z',
    ]);
    expect(body.nextCursor).toBeNull();
  });

  it('describes each encounter and hides other doctors cancellation details', async () => {
    const { items } = (await encounters(doctor.token).expect(200)).body as EncounterPage;
    const byId = (id: string) => items.find((item) => item.id === id);

    expect(byId(upcoming)).toMatchObject({
      kind: 'appointment',
      status: 'confirmed',
      visitType: 'routine',
      own: true,
      restricted: false,
      attendanceConfirmedAt: '2026-11-19T10:00:00.000Z',
      doctor: { id: doctor.id, fullName: DOCTOR },
      specialty: { name: expect.any(String) as unknown },
      cancellation: null,
      note: null,
      examRequests: [],
      followUp: null,
      documents: [],
      metrics: null,
    });
    expect(byId(ownCancelled)).toMatchObject({
      status: 'cancelled',
      cancellation: { byRole: 'doctor', reason: 'Motivo do médico' },
    });
    expect(byId(exam.id)).toEqual({
      kind: 'exam',
      id: exam.id,
      at: '2026-11-18T12:00:00.000Z',
      status: 'completed',
      examType: { id: expect.any(String) as unknown, name: 'Hemograma', kind: 'lab' },
      unit: { id: expect.any(String) as unknown, name: 'Unidade Central' },
      result: { version: 1, amended: false, receivedAt: expect.any(String) as unknown },
    });
    expect(byId(ownVisit)).toMatchObject({
      metrics: { systolic: 121, diastolic: 79, weightKg: null, recordedAt: '2026-11-10T13:20:00.000Z' },
    });
    expect(byId(otherVisit)).toMatchObject({ metrics: { weightKg: 74.5 } });
    expect(JSON.stringify(items)).not.toContain('13.8');
    expect(byId(otherCancelled)).toMatchObject({
      status: 'cancelled',
      own: false,
      doctor: { fullName: OTHER },
      cancellation: null,
    });
  });

  it('keeps only the encounters of the doctor with the mine filter', async () => {
    const { items } = (await encounters(doctor.token, { filter: 'mine' }).expect(200)).body as EncounterPage;

    expect(items.map((item) => item.id)).toEqual([upcoming, ownCancelled, ownVisit]);
  });

  it('keeps only the appointments in any of the specialties of the doctor', async () => {
    const original = await valueOf<string>(context.db, sql`select specialty_id as value from bookings where id = ${otherCancelled}`);
    const second = await valueOf<string>(
      context.db,
      sql`select id as value from specialties
        where id <> ${original} and council = (select council from specialties where id = ${original}) limit 1`,
    );
    await context.db.execute(sql`update bookings set specialty_id = ${second} where id = ${otherCancelled}`);
    const ids = async () =>
      ((await encounters(doctor.token, { filter: 'specialties' }).expect(200)).body as EncounterPage).items;

    const withoutSecond = await ids();
    await context.db.execute(sql`
      insert into doctor_specialties (doctor_id, specialty_id, council, position)
      select doctor_id, ${second}, council, 1 from doctor_specialties where doctor_id = ${doctor.id}
    `);
    const withSecond = await ids();
    await context.db.execute(sql`delete from doctor_specialties where doctor_id = ${doctor.id} and specialty_id = ${second}`);
    await context.db.execute(sql`update bookings set specialty_id = ${original} where id = ${otherCancelled}`);

    expect(withoutSecond.every((item) => item.kind === 'appointment')).toBe(true);
    expect(withoutSecond.map((item) => item.id)).not.toContain(otherCancelled);
    expect(withoutSecond.map((item) => item.id)).toContain(otherVisit);
    expect(withoutSecond).toHaveLength(7);
    expect(withSecond.map((item) => item.id)).toContain(otherCancelled);
    expect(withSecond).toHaveLength(8);
  });

  it('walks every page with the cursor without repeating or skipping encounters', async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const query: Record<string, string | number> = cursor ? { limit: 2, cursor } : { limit: 2 };
      const page = (await encounters(doctor.token, query).expect(200)).body as EncounterPage;
      expect(page.items.length).toBeLessThanOrEqual(2);
      seen.push(...page.items.map(({ id }) => id));
      cursor = page.nextCursor;
    } while (cursor);

    expect(seen).toHaveLength(9);
    expect(new Set(seen).size).toBe(9);
  });

  it('rejects a tampered cursor, a page larger than 10 and an unknown filter', async () => {
    await encounters(doctor.token, { cursor: 'not-a-cursor' }).expect(400);
    await encounters(doctor.token, { cursor: Buffer.from('["x","y"]').toString('base64url') }).expect(400);
    await encounters(doctor.token, { limit: 11 }).expect(400);
    await encounters(doctor.token, { filter: 'others' }).expect(400);
  });

  it('audits the read of the section without health data', async () => {
    await encounters(doctor.token).expect(200);

    const [audit] = await rowsOf<{ entity_id: string; metadata: object }>(
      context.db,
      sql`select entity_id, metadata from audit_logs
        where action = 'patient_chart.read' and actor_id = ${doctor.id} order by id desc limit 1`,
    );
    expect(audit).toEqual({ entity_id: patientId, metadata: { section: 'encounters' } });
  });

  it('answers 403 to a doctor with no care link and for another patient of a linked doctor', async () => {
    const otherPatient = await valueOf<string>(
      context.db,
      sql`select id as value from users u where id <> ${patientId}
        and not exists (select 1 from doctor_profiles p where p.user_id = u.id) limit 1`,
    );

    expect((await encounters(stranger.token).expect(403)).body).toMatchObject({ code: 'FORBIDDEN_NO_LINK' });
    expect((await encounters(doctor.token, {}, otherPatient).expect(403)).body).toMatchObject({
      code: 'FORBIDDEN_NO_LINK',
    });
    expect((await exams(doctor.token, {}, otherPatient).expect(403)).body).toMatchObject({ code: 'FORBIDDEN_NO_LINK' });
  });

  it('refuses patients and admins', async () => {
    const admin = await createAdmin(context, 'admin.atendimentos@email.com');
    for (const token of [context.patient, admin]) {
      expect((await encounters(token).expect(403)).body).toMatchObject({ code: 'FORBIDDEN' });
      expect((await exams(token).expect(403)).body).toMatchObject({ code: 'FORBIDDEN' });
    }
  });
});

describe('GET /api/doctor/patients/:patientId/exams', () => {
  it('lists an exam booked without a request with its result arrival', async () => {
    const response = await exams(doctor.token).expect(200);

    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toEqual({
      items: [
        {
          id: exam.id,
          at: '2026-11-18T12:00:00.000Z',
          progress: 'resulted',
          examType: { id: expect.any(String) as unknown, name: 'Hemograma', kind: 'lab' },
          request: null,
          booking: {
            id: exam.id,
            startsAt: '2026-11-18T12:00:00.000Z',
            status: 'completed',
            unit: { id: expect.any(String) as unknown, name: 'Unidade Central' },
          },
          result: { version: 1, amended: false, receivedAt: expect.any(String) as unknown },
        },
      ],
      nextCursor: null,
    });
    expect(JSON.stringify(response.body)).not.toContain('13.8');
  });

  it('filters by progress and rejects an unknown one', async () => {
    expect(((await exams(doctor.token, { status: 'resulted' }).expect(200)).body as ExamPage).items).toHaveLength(1);
    expect(((await exams(doctor.token, { status: 'scheduled' }).expect(200)).body as ExamPage).items).toEqual([]);
    expect(((await exams(doctor.token, { status: 'requested' }).expect(200)).body as ExamPage).items).toEqual([]);
    await exams(doctor.token, { status: 'done' }).expect(400);
  });

  it('answers 403 to a doctor with no care link', async () => {
    expect((await exams(stranger.token).expect(403)).body).toMatchObject({ code: 'FORBIDDEN_NO_LINK' });
  });
});
