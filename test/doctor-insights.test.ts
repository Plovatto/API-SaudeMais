import { sql } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createDoctor, setupClinic, type Clinic } from './support/doctors.js';
import { insertAppointment } from './support/report-bookings.js';
import { as, createPatient } from './support/users.js';

const DOCTOR = 'Dra. Indicadores Teste';
const NEWCOMER = 'nova.paciente@email.com';
const REGULAR = 'paciente.retorno@email.com';
const ABSENT = 'paciente.falta@email.com';

let context: Clinic;
let doctor: { token: string; id: string };

async function appointment(startsAt: string, status: string, email: string, role?: 'patient' | 'doctor') {
  const result = await insertAppointment(context.db, startsAt, status, { doctor: DOCTOR, email, ...(role && { role }) });
  const id = (result as { rows: { id?: string }[] }).rows[0]?.id;
  if (!id) throw new Error('The appointment was not inserted');
  return id;
}

const event = (bookingId: string, type: 'created' | 'confirmed', at: string) =>
  context.db.execute(sql`
    insert into booking_events (booking_id, event_type, actor_type, to_status, created_at)
    values (${bookingId}, ${type}, 'system', ${type === 'created' ? 'pending' : 'confirmed'}, ${at}::timestamptz)
  `);

async function confirmedAfter(bookingId: string, created: string, confirmed: string) {
  await event(bookingId, 'created', created);
  await event(bookingId, 'confirmed', confirmed);
}

beforeAll(async () => {
  context = await setupClinic();
  const created = await createDoctor(context, 'indicadores@email.com', DOCTOR, '77701');
  doctor = { token: created.token, id: created.doctor.id };
  for (const email of [NEWCOMER, REGULAR, ABSENT]) await createPatient(context, email);
  for (const statement of [
    sql`update doctor_profiles set appointment_duration_min = 30 where user_id = ${doctor.id}`,
    sql`delete from doctor_schedule_ranges where doctor_id = ${doctor.id}`,
    sql`update doctor_schedule_days set is_active = weekday between 1 and 5 where doctor_id = ${doctor.id}`,
    sql`insert into doctor_schedule_ranges (doctor_id, weekday, start_min, end_min)
      select ${doctor.id}, weekday, 540, 600 from doctor_schedule_days where doctor_id = ${doctor.id} and is_active`,
    sql`insert into doctor_time_off (doctor_id, date) values (${doctor.id}, '2026-11-17')`,
  ])
    await context.db.execute(statement);
  const previousFirst = await appointment('2026-11-06T12:00:00Z', 'completed', REGULAR);
  await confirmedAfter(previousFirst, '2026-11-05T12:00:00Z', '2026-11-05T13:00:00Z');
  await appointment('2026-11-09T12:00:00Z', 'completed', REGULAR);
  const first = await appointment('2026-11-13T12:00:00Z', 'completed', NEWCOMER);
  await confirmedAfter(first, '2026-11-10T12:00:00Z', '2026-11-10T14:00:00Z');
  const back = await appointment('2026-11-16T12:00:00Z', 'completed', REGULAR);
  await confirmedAfter(back, '2026-11-15T12:00:00Z', '2026-11-16T00:00:00Z');
  const missed = await appointment('2026-11-16T12:30:00Z', 'no_show', ABSENT);
  await confirmedAfter(missed, '2026-11-14T12:00:00Z', '2026-11-14T18:00:00Z');
  await appointment('2026-11-18T12:00:00Z', 'cancelled', NEWCOMER, 'patient');
  await appointment('2026-11-19T12:00:00Z', 'cancelled', REGULAR, 'doctor');
  await appointment('2026-11-19T12:30:00Z', 'pending', ABSENT);
  await appointment('2026-11-20T12:00:00Z', 'completed', ABSENT);
}, 60_000);

const insights = (token: string, query: Record<string, string | number> = {}) =>
  request(context.app).get('/api/doctor/insights').query(query).set(as(token));

describe('GET /api/doctor/insights', () => {
  it('sums the last full days and compares them with the previous equal period', async () => {
    const response = await insights(doctor.token, { days: 7 }).expect(200);

    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toMatchObject({
      period: { from: '2026-11-13', to: '2026-11-19', days: 7 },
      previousPeriod: { from: '2026-11-06', to: '2026-11-12' },
      current: {
        total: 5,
        completed: 2,
        noShow: 1,
        cancelled: 2,
        cancelledByPatient: 1,
        cancelledByDoctor: 1,
        noShowRate: 0.333,
        cancellationRate: 0.4,
        patientCancellationRate: 0.2,
        doctorCancellationRate: 0.2,
        medianConfirmHours: 6,
        booked: 3,
        offered: 8,
        occupancyRate: 0.375,
        newPatients: 1,
        returningPatients: 1,
      },
      previous: {
        total: 2,
        completed: 2,
        noShow: 0,
        cancelled: 0,
        noShowRate: 0,
        cancellationRate: 0,
        medianConfirmHours: 1,
        booked: 2,
        offered: 10,
        occupancyRate: 0.2,
        newPatients: 1,
        returningPatients: 0,
      },
    });
  });

  it('returns one point per day of the period for the sparklines', async () => {
    const { series } = (await insights(doctor.token, { days: 7 }).expect(200)).body as {
      series: { date: string; [key: string]: unknown }[];
    };

    expect(series.map(({ date }) => date)).toEqual([
      '2026-11-13',
      '2026-11-14',
      '2026-11-15',
      '2026-11-16',
      '2026-11-17',
      '2026-11-18',
      '2026-11-19',
    ]);
    expect(series[0]).toEqual({
      date: '2026-11-13',
      total: 1,
      completed: 1,
      noShow: 0,
      awaitingRecord: 0,
      cancelled: 0,
      booked: 1,
      offered: 2,
      medianConfirmHours: 2,
      newPatients: 1,
      returningPatients: 0,
    });
    expect(series[3]).toMatchObject({ completed: 1, noShow: 1, booked: 2, offered: 2, medianConfirmHours: 9 });
    expect(series[4]).toMatchObject({ offered: 0, booked: 0 });
  });

  it('defaults to 30 days and accepts only 7, 30 or 90', async () => {
    const response = await insights(doctor.token).expect(200);

    expect(response.body).toMatchObject({ period: { from: '2026-10-21', to: '2026-11-19', days: 30 } });
    expect((response.body as { series: unknown[] }).series).toHaveLength(30);
    await insights(doctor.token, { days: 14 }).expect(400);
  });

  it('counts only the logged doctor appointments', async () => {
    const other = await createDoctor(context, 'outro.indicadores@email.com', 'Dr. Outro Indicador', '77702');

    const response = await insights(other.token, { days: 7 }).expect(200);

    expect(response.body).toMatchObject({
      current: { total: 0, completed: 0, noShowRate: null, cancellationRate: null, medianConfirmHours: null },
    });
  });

  it('offers no slots on days the unit is closed', async () => {
    await context.db.execute(sql`
      insert into unit_closures (unit_id, starts_on, ends_on, kind, reason)
      values (null, '2026-11-18', '2026-11-18', 'holiday', 'Holiday')
    `);
    try {
      const response = await insights(doctor.token, { days: 7 }).expect(200);
      const { series } = response.body as { series: { date: string; offered: number }[] };

      expect(series.find(({ date }) => date === '2026-11-18')).toMatchObject({ offered: 0 });
      expect(response.body).toMatchObject({ current: { offered: 6 } });
    } finally {
      await context.db.execute(sql`delete from unit_closures where starts_on = '2026-11-18'`);
    }
  });

  it('refuses accounts without the doctor role', async () => {
    expect((await insights(context.patient).expect(403)).body).toMatchObject({ code: 'FORBIDDEN' });
  });
});
