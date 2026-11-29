import type pg from 'pg';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '@/database/migrate.js';
import { createDb } from '@/database/pg-client.js';
import { buildTestApp } from '../test/support/build-test-app.js';
import { seedWithoutSampleBookings } from '../test/support/doctors.js';
import { fixedClock } from '../test/support/fixed-clock.js';
import { as, createAdmin, createPatient, START } from '../test/support/users.js';
import { createCleanPool } from './support/pg-test-pool.js';

const MONDAY = '2026-11-23';
const STARTS = ['11:00', '11:30', '12:00', '12:30', '13:00', '13:30'].map((time) => `${MONDAY}T${time}:00.000Z`);

interface Doctor {
  id: string;
  specialty_id: string;
  unit_id: string;
}

describe('unit closures on PostgreSQL', () => {
  let pool: pg.Pool;
  let context: ReturnType<typeof buildTestApp>;
  let carlos: Doctor;
  let admin: string;

  beforeEach(async () => {
    pool = await createCleanPool();
    await runMigrations(pool);
    const db = createDb(pool);
    context = buildTestApp({}, { db, clock: fixedClock(START) });
    await seedWithoutSampleBookings(context.modules);
    const doctors = await pool.query<Doctor>(
      `select u.id, p.specialty_id, p.unit_id from users u join doctor_profiles p on p.user_id = u.id
       where u.full_name = 'Dr. Carlos Mendes'`,
    );
    const doctor = doctors.rows[0];
    if (!doctor) throw new Error('Dr. Carlos Mendes was not seeded');
    carlos = doctor;
    admin = await createAdmin({ auth: context.modules.users.service, db }, 'admin.fechamento.pg@email.com');
  });

  afterEach(async () => {
    await pool.end();
  });

  const insertClosure = (unitId: string | null, startsOn: string, endsOn: string, kind = 'holiday', reason = 'Feriado') =>
    pool.query('insert into unit_closures (unit_id, starts_on, ends_on, kind, reason) values ($1, $2, $3, $4, $5)', [
      unitId,
      startsOn,
      endsOn,
      kind,
      reason,
    ]);

  const closeMonday = (cancelAffected = true) =>
    request(context.app)
      .post('/api/admin/unit-closures')
      .set(as(admin))
      .send({ unitIds: [carlos.unit_id], startsOn: MONDAY, endsOn: MONDAY, kind: 'maintenance', reason: 'Reforma', cancelAffected });

  const activeOnMonday = async () =>
    (
      await pool.query<{ total: number }>(
        `select count(*)::int as total from bookings
         where unit_id = $1 and status in ('pending', 'confirmed')
           and starts_at >= '2026-11-23T03:00:00Z' and starts_at < '2026-11-24T03:00:00Z'`,
        [carlos.unit_id],
      )
    ).rows[0]?.total;

  it('enforces the period, kind, reason and one closure per unit and period, all units included', async () => {
    await expect(insertClosure(null, '2026-12-02', '2026-12-01')).rejects.toMatchObject({
      code: '23514',
      constraint: 'unit_closures_period_check',
    });
    await expect(insertClosure(null, '2026-12-01', '2027-01-30')).rejects.toMatchObject({
      constraint: 'unit_closures_period_check',
    });
    await expect(insertClosure(null, '2026-12-01', '2026-12-01', 'party')).rejects.toMatchObject({
      constraint: 'unit_closures_kind_check',
    });
    await expect(insertClosure(null, '2026-12-01', '2026-12-01', 'other', ' ')).rejects.toMatchObject({
      constraint: 'unit_closures_reason_check',
    });
    await insertClosure(null, '2026-12-01', '2026-12-01');
    await expect(insertClosure(null, '2026-12-01', '2026-12-01')).rejects.toMatchObject({
      code: '23505',
      constraint: 'unit_closures_unit_period_key',
    });
    await insertClosure(carlos.unit_id, '2026-12-01', '2026-12-01');
    await expect(insertClosure(carlos.unit_id, '2026-12-01', '2026-12-01')).rejects.toMatchObject({
      constraint: 'unit_closures_unit_period_key',
    });
  });

  it('never leaves an active booking on a day closed while patients are booking it', async () => {
    const patients = await Promise.all(
      STARTS.map((_, index) => createPatient({ auth: context.modules.users.service }, `corrida.fechamento${index}@email.com`)),
    );
    const bookings = STARTS.map((startsAt, index) =>
      request(context.app)
        .post('/api/appointments')
        .set(as(patients[index] ?? ''))
        .send({ doctorId: carlos.id, specialtyId: carlos.specialty_id, visitType: 'routine', startsAt }),
    );

    const [closure, ...responses] = await Promise.all([closeMonday(), ...bookings]);

    expect(closure.status).toBe(201);
    for (const response of responses) expect([201, 422]).toContain(response.status);
    expect(await activeOnMonday()).toBe(0);
    const cancelled = await pool.query<{ total: number }>(
      "select count(*)::int as total from bookings where status = 'cancelled' and cancelled_by_role = 'admin' and cancel_reason = 'Reforma'",
    );
    expect(cancelled.rows[0]?.total).toBe(responses.filter((response) => response.status === 201).length);
  });

  it('creates one closure when the same request is sent twice at once', async () => {
    const responses = await Promise.all([closeMonday(), closeMonday()]);

    expect(responses.map((response) => response.status)).toEqual([201, 201]);
    const rows = await pool.query<{ total: number }>('select count(*)::int as total from unit_closures');
    expect(rows.rows[0]?.total).toBe(1);
    const audits = await pool.query<{ total: number }>(
      "select count(*)::int as total from audit_logs where action = 'unit_closure.created'",
    );
    expect(audits.rows[0]?.total).toBe(1);
  });
});
