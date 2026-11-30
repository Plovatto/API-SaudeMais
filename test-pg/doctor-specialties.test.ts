import type pg from 'pg';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '@/database/migrate.js';
import { createDb } from '@/database/pg-client.js';
import { buildTestApp } from '../test/support/build-test-app.js';
import { seedWithoutSampleBookings } from '../test/support/doctors.js';
import { fixedClock } from '../test/support/fixed-clock.js';
import { as, createAdmin, signUp, START } from '../test/support/users.js';
import { createCleanPool } from './support/pg-test-pool.js';

describe('doctor specialties on PostgreSQL', () => {
  let pool: pg.Pool;
  let context: ReturnType<typeof buildTestApp>;
  let doctorId: string;
  let cardiology: string;
  let dermatology: string;
  let admin: string;

  beforeEach(async () => {
    pool = await createCleanPool();
    await runMigrations(pool);
    const db = createDb(pool);
    context = buildTestApp({}, { db, clock: fixedClock(START) });
    await seedWithoutSampleBookings(context.modules);
    const ids = await pool.query<{ doctor: string; cardiology: string; dermatology: string }>(`
      select u.id as doctor, p.specialty_id as cardiology, (select id from specialties where name = 'Dermatologia') as dermatology
      from users u join doctor_profiles p on p.user_id = u.id where u.full_name = 'Dr. Carlos Mendes'
    `);
    const row = ids.rows[0];
    if (!row) throw new Error('Dr. Carlos Mendes was not seeded');
    ({ doctor: doctorId, cardiology, dermatology } = row);
    admin = await createAdmin({ auth: context.modules.users.service, db }, 'admin.especialidades@email.com');
  });

  afterEach(async () => {
    await pool.end();
  });

  const save = (specialtyIds: string[]) =>
    request(context.app)
      .patch(`/api/admin/users/${doctorId}/doctor-profile`)
      .set(as(admin))
      .send({ specialties: specialtyIds.map((specialtyId) => ({ specialtyId })) });

  const listed = async () =>
    (
      await pool.query<{ specialty_id: string }>(
        'select specialty_id from doctor_specialties where doctor_id = $1 order by position',
        [doctorId],
      )
    ).rows.map((row) => row.specialty_id);

  const primary = async () =>
    (await pool.query<{ specialty_id: string }>('select specialty_id from doctor_profiles where user_id = $1', [doctorId]))
      .rows[0]?.specialty_id;

  it('keeps the primary pointer on position 0 when two admins reorder at the same time', async () => {
    await save([cardiology, dermatology]).expect(200);

    const responses = await Promise.all([save([dermatology, cardiology]), save([cardiology, dermatology])]);

    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    const order = await listed();
    expect(order).toHaveLength(2);
    expect(await primary()).toBe(order[0]);
  });

  it('never leaves a booking on a specialty removed at the same time', async () => {
    await save([cardiology, dermatology]).expect(200);
    const patient = await signUp(context.app, 'corrida@email.com');

    const [booking, removal] = await Promise.all([
      request(context.app).post('/api/appointments').set(as(patient)).send({
        doctorId,
        specialtyId: dermatology,
        visitType: 'first_visit',
        startsAt: '2026-11-23T11:00:00.000Z',
      }),
      save([cardiology]),
    ]);

    const statuses = [booking.status, removal.status];
    expect([
      [201, 409],
      [422, 200],
    ]).toContainEqual(statuses);
  });
});
