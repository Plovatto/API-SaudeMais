import type pg from 'pg';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '@/database/migrate.js';
import { createDb } from '@/database/pg-client.js';
import { EXAMPLE_DOCTOR, EXAMPLE_PATIENT } from '@/modules/seed/seed.data.js';
import { buildTestApp } from '../test/support/build-test-app.js';
import { seedWithoutSampleBookings } from '../test/support/doctors.js';
import { fixedClock } from '../test/support/fixed-clock.js';
import { as, START } from '../test/support/users.js';
import { createCleanPool } from './support/pg-test-pool.js';

const BOOKED_AT = '2026-11-23T11:00:00.000Z';

describe('visit progress on PostgreSQL', () => {
  let pool: pg.Pool;
  let app: ReturnType<typeof buildTestApp>['app'];

  beforeEach(async () => {
    pool = await createCleanPool();
    await runMigrations(pool);
    const context = buildTestApp({}, { db: createDb(pool), clock: fixedClock(START) });
    app = context.app;
    await seedWithoutSampleBookings(context.modules);
  });

  afterEach(async () => {
    await pool.end();
  });

  async function confirmedAt(startsAt: string) {
    const signIn = async ({ email, password }: { email: string; password: string }) =>
      ((await request(app).post('/api/users/login').send({ email, password }).expect(200)).body as { token: string })
        .token;
    const [patient, doctor] = await Promise.all([signIn(EXAMPLE_PATIENT), signIn(EXAMPLE_DOCTOR)]);
    const doctorRow = await pool.query<{ id: string; specialty_id: string }>(
      'select user_id as id, specialty_id from doctor_profiles join users on users.id = user_id where full_name = $1',
      [EXAMPLE_DOCTOR.fullName],
    );
    const { id: doctorId, specialty_id: specialtyId } = doctorRow.rows[0] ?? { id: '', specialty_id: '' };
    const { id } = (
      await request(app)
        .post('/api/appointments')
        .set(as(patient))
        .send({ doctorId, specialtyId, visitType: 'routine', startsAt: BOOKED_AT })
        .expect(201)
    ).body as { id: string };
    await request(app).post(`/api/appointments/${id}/confirm`).set(as(doctor)).send({ startsAt: BOOKED_AT }).expect(200);
    await pool.query("update bookings set starts_at = $2, ends_at = $2::timestamptz + interval '30 minutes' where id = $1", [
      id,
      startsAt,
    ]);
    const act = (action: string, token: string) =>
      request(app).post(`/api/appointments/${id}/${action}`).set(as(token)).send({ startsAt });
    const row = async () =>
      (
        await pool.query<{ status: string; arrived_at: Date | null; started_at: Date | null }>(
          'select status, arrived_at, started_at from bookings where id = $1',
          [id],
        )
      ).rows[0];
    const events = async () =>
      (
        await pool.query<{ event_type: string }>(
          "select event_type from booking_events where booking_id = $1 and event_type not in ('created', 'confirmed') order by created_at, id",
          [id],
        )
      ).rows.map((event) => event.event_type);
    return { id, patient, doctor, act, row, events };
  }

  it('keeps either the arrival or the patient cancellation when they race, never both', async () => {
    const { patient, doctor, act, row, events } = await confirmedAt('2026-11-20T12:30:00.000Z');

    const [arrived, cancelled] = await Promise.all([act('arrival', doctor), act('cancel', patient)]);

    expect([arrived.status, cancelled.status].sort()).toEqual([200, 409]);
    const stored = await row();
    if (arrived.status === 200) {
      expect(stored).toMatchObject({ status: 'confirmed', arrived_at: START });
      expect(await events()).toEqual(['arrived']);
    } else {
      expect(stored).toMatchObject({ status: 'cancelled', arrived_at: null });
      expect(await events()).toEqual(['cancelled']);
    }
  });

  it('applies only one of a start and an undo that race', async () => {
    const { doctor, act, row, events } = await confirmedAt('2026-11-20T12:30:00.000Z');
    await act('arrival', doctor).expect(200);

    const [started, undone] = await Promise.all([act('start', doctor), act('arrival/undo', doctor)]);

    expect([started.status, undone.status].sort()).toEqual([200, 409]);
    expect(await row()).toMatchObject(
      started.status === 200 ? { arrived_at: START, started_at: START } : { arrived_at: null, started_at: null },
    );
    expect(await events()).toEqual(started.status === 200 ? ['arrived', 'started'] : ['arrived', 'arrival_undone']);
  });

  it('records either the no-show or the arrival when they race', async () => {
    const { doctor, act, row, events } = await confirmedAt('2026-11-20T11:00:00.000Z');

    const [noShow, arrived] = await Promise.all([act('no-show', doctor), act('arrival', doctor)]);

    expect([noShow.status, arrived.status].sort()).toEqual([200, 409]);
    expect(await row()).toMatchObject(
      noShow.status === 200 ? { status: 'no_show', arrived_at: null } : { status: 'confirmed', arrived_at: START },
    );
    expect(await events()).toEqual(noShow.status === 200 ? ['no_show'] : ['arrived']);
  });

  it('rejects visit progress that breaks the rules in the database itself', async () => {
    const { id } = await confirmedAt('2026-11-20T12:30:00.000Z');
    const update = (set: string, values: unknown[] = []) =>
      pool.query(`update bookings set ${set} where id = $1`, [id, ...values]);
    const violates = (constraint: string) => ({ code: '23514', constraint });

    await expect(update("arrived_at = starts_at - interval '61 minutes'")).rejects.toMatchObject(
      violates('bookings_visit_progress_check'),
    );
    await expect(update('started_at = starts_at')).rejects.toMatchObject(violates('bookings_visit_progress_check'));
    await expect(
      update("arrived_at = starts_at, started_at = starts_at - interval '1 minute'"),
    ).rejects.toMatchObject(violates('bookings_visit_progress_check'));
    await expect(update("arrived_at = starts_at, status = 'no_show'")).rejects.toMatchObject(
      violates('bookings_visit_progress_check'),
    );
    await expect(update("arrived_at = starts_at - interval '60 minutes'")).resolves.toMatchObject({ rowCount: 1 });
    await expect(
      pool.query(
        "insert into booking_events (booking_id, event_type, actor_type, from_status, to_status) values ($1, 'arrived', 'system', 'confirmed', 'completed')",
        [id],
      ),
    ).rejects.toMatchObject(violates('booking_events_visit_progress_check'));
  });
});
