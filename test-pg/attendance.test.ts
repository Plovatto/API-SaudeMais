import type pg from 'pg';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '@/database/migrate.js';
import { createDb } from '@/database/pg-client.js';
import { buildTestApp } from '../test/support/build-test-app.js';
import { seedWithoutSampleBookings } from '../test/support/doctors.js';
import { fixedClock } from '../test/support/fixed-clock.js';
import { HOUR, signUp, START } from '../test/support/users.js';
import { createCleanPool } from './support/pg-test-pool.js';

const PATIENT_EMAIL = 'presenca@email.com';

describe('attendance links on PostgreSQL', () => {
  let pool: pg.Pool;
  let context: ReturnType<typeof buildTestApp>;
  let bookingId: string;
  let token: string;

  beforeEach(async () => {
    pool = await createCleanPool();
    await runMigrations(pool);
    context = buildTestApp({}, { db: createDb(pool), clock: fixedClock(START) });
    await seedWithoutSampleBookings(context.modules);
    await signUp(context.app, PATIENT_EMAIL);
    const startsAt = new Date(START.getTime() + 3 * HOUR);
    const inserted = await pool.query<{ id: string }>(
      `insert into bookings (kind, patient_id, unit_id, doctor_id, specialty_id, visit_type, starts_at, ends_at, status)
       select 'appointment', patient.id, p.unit_id, p.user_id, p.specialty_id, 'routine', $2, $3, 'confirmed'
       from users patient, doctor_profiles p join users d on d.id = p.user_id
       where patient.email = $1 and d.full_name = 'Dr. Carlos Mendes'
       returning id`,
      [PATIENT_EMAIL, startsAt.toISOString(), new Date(startsAt.getTime() + 0.5 * HOUR).toISOString()],
    );
    bookingId = inserted.rows[0]?.id ?? '';
    await context.modules.maintenance.run();
    await context.mail.drain();
    const mail = context.mailer.sent.find(({ to }) => to === PATIENT_EMAIL);
    token = /presenca#token=([A-Za-z0-9_-]{43})/.exec(mail?.text ?? '')?.[1] ?? '';
  });

  afterEach(async () => {
    await pool.end();
  });

  const post = (path: string, body: object) => request(context.app).post(`/api/attendance/${path}`).send(body);

  const booking = async () =>
    (
      await pool.query<{ status: string; attendance_confirmed_at: Date | null; events: number }>(
        `select status, attendance_confirmed_at,
           (select count(*)::int from booking_events e where e.booking_id = b.id and e.event_type = 'attendance_confirmed') as events
         from bookings b where id = $1`,
        [bookingId],
      )
    ).rows[0];

  it('records a single confirmation when the link is used twice at once', async () => {
    const responses = await Promise.all([post('confirm', { token }), post('confirm', { token })]);

    expect(responses.map(({ status }) => status)).toEqual([200, 200]);
    expect(await booking()).toMatchObject({ status: 'confirmed', events: 1 });
  });

  it('cancels only once when two cancellations race', async () => {
    const responses = await Promise.all([post('cancel', { token }), post('cancel', { token })]);

    expect(responses.map(({ status }) => status).sort()).toEqual([204, 409]);
    expect(await booking()).toMatchObject({ status: 'cancelled', attendance_confirmed_at: null });
  });

  it('never leaves a cancelled booking with a confirmed attendance when confirm and cancel race', async () => {
    const [confirm, cancel] = await Promise.all([post('confirm', { token }), post('cancel', { token })]);

    expect(cancel.status).toBe(204);
    expect([200, 409]).toContain(confirm.status);
    expect(await booking()).toMatchObject({ status: 'cancelled', attendance_confirmed_at: null });
  });

  it('refuses an attendance confirmation on a booking that is not confirmed', async () => {
    await pool.query("update bookings set status = 'cancelled', cancelled_at = now(), cancelled_by_role = 'system' where id = $1", [
      bookingId,
    ]);

    await expect(
      pool.query('update bookings set attendance_confirmed_at = $2 where id = $1', [bookingId, START.toISOString()]),
    ).rejects.toThrow(/bookings_attendance_check/);
  });

  it('refuses a token that is not a sha-256 hash or that outlives its booking start', async () => {
    await expect(
      pool.query("insert into attendance_tokens (booking_id, token_hash, expires_at) values ($1, 'abc', now() + interval '1 hour')", [
        bookingId,
      ]),
    ).rejects.toThrow(/attendance_tokens_token_hash_check/);
    await expect(
      pool.query(
        "insert into attendance_tokens (booking_id, token_hash, created_at, expires_at) values ($1, repeat('a', 64), now(), now() - interval '1 hour')",
        [bookingId],
      ),
    ).rejects.toThrow(/attendance_tokens_period_check/);
  });
});
