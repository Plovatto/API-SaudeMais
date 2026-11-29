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

interface Entry {
  type: string;
  id: string;
  at: string;
  [key: string]: unknown;
}

interface TimelinePage {
  items: Entry[];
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

const timeline = (token: string, query: Record<string, string | number> = {}, id = patientId) =>
  request(context.app).get(`/api/doctor/patients/${id}/timeline`).query(query).set(as(token));

describe('GET /api/doctor/patients/:patientId/summary', () => {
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
      counts: { completed: 3, noShow: 1, upcoming: 1 },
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

describe('GET /api/doctor/patients/:patientId/timeline', () => {
  it('merges appointments, exams, results and metrics newest first', async () => {
    const response = await timeline(doctor.token).expect(200);
    const body = response.body as TimelinePage;

    expect(response.headers['cache-control']).toBe('no-store');
    expect(body.items.map(({ type, at }) => `${type}@${at}`)).toEqual([
      'appointment@2026-11-26T13:00:00.000Z',
      'appointment@2026-11-25T13:00:00.000Z',
      'result@2026-11-20T12:00:00.000Z',
      'exam@2026-11-18T12:00:00.000Z',
      'appointment@2026-11-14T13:00:00.000Z',
      'appointment@2026-11-12T13:00:00.000Z',
      'metric@2026-11-10T13:20:00.000Z',
      'appointment@2026-11-10T13:00:00.000Z',
      'appointment@2026-10-05T13:00:00.000Z',
      'metric@2026-10-01T13:20:00.000Z',
    ]);
    expect(body.nextCursor).toEqual(expect.any(String));
  });

  it('describes each entry by type and hides other doctors cancellation details', async () => {
    const { items } = (await timeline(doctor.token).expect(200)).body as TimelinePage;
    const byId = (type: string, id: string) => items.find((entry) => entry.type === type && entry.id === id);

    expect(byId('appointment', upcoming)).toMatchObject({
      status: 'confirmed',
      visitType: 'routine',
      own: true,
      attendanceConfirmedAt: '2026-11-19T10:00:00.000Z',
      doctor: { id: doctor.id, fullName: DOCTOR },
      specialty: { name: expect.any(String) as unknown },
      cancellation: null,
    });
    expect(byId('appointment', ownCancelled)).toMatchObject({
      status: 'cancelled',
      cancellation: { byRole: 'doctor', reason: 'Motivo do médico' },
    });
    expect(byId('exam', exam.id)).toMatchObject({
      status: 'completed',
      examType: { name: 'Hemograma', kind: 'lab' },
      hasResult: true,
    });
    expect(items.find((entry) => entry.type === 'result')).toMatchObject({
      examId: exam.id,
      examType: { name: 'Hemograma' },
      version: 1,
      amended: false,
    });
    expect(byId('metric', ownVisit)).toMatchObject({
      appointmentId: ownVisit,
      systolic: 121,
      diastolic: 79,
      weightKg: null,
    });
    expect(JSON.stringify(items)).not.toContain('13.8');
    expect(byId('appointment', otherCancelled)).toMatchObject({
      status: 'cancelled',
      own: false,
      doctor: { fullName: OTHER },
      cancellation: null,
    });
  });

  it('walks every page with the cursor without repeating or skipping entries', async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const query: Record<string, string | number> = cursor ? { limit: 3, cursor } : { limit: 3 };
      const page = (await timeline(doctor.token, query).expect(200)).body as TimelinePage;
      expect(page.items.length).toBeLessThanOrEqual(3);
      seen.push(...page.items.map(({ type, id }) => `${type}:${id}`));
      cursor = page.nextCursor;
    } while (cursor);

    expect(seen).toHaveLength(12);
    expect(new Set(seen).size).toBe(12);
  });

  it('rejects a tampered cursor and a page larger than 10', async () => {
    await timeline(doctor.token, { cursor: 'not-a-cursor' }).expect(400);
    await timeline(doctor.token, { cursor: Buffer.from('["x","appointment","y"]').toString('base64url') }).expect(400);
    await timeline(doctor.token, { limit: 11 }).expect(400);
  });

  it('answers 403 to a doctor with no care link', async () => {
    expect((await timeline(stranger.token).expect(403)).body).toMatchObject({ code: 'FORBIDDEN_NO_LINK' });
  });
});
