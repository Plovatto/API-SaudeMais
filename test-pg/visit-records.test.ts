import { sql } from 'drizzle-orm';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '@/database/migrate.js';
import { createDb, type Database } from '@/database/pg-client.js';
import { fulfilExamRequest } from '@/modules/visit-records/visit-records.repository.js';
import { bookings } from '@/database/schema/bookings.js';
import { newPublicCode } from '@/modules/exam-bookings/exam-bookings.code.js';
import { buildTestApp } from '../test/support/build-test-app.js';
import { fixedClock } from '../test/support/fixed-clock.js';
import { START } from '../test/support/users.js';
import { createCleanPool } from './support/pg-test-pool.js';

describe('visit records on PostgreSQL', () => {
  let pool: pg.Pool;
  let db: Database;
  let appointmentId: string;
  let patientId: string;
  let otherPatientId: string;
  let offer: { unitId: string; examTypeId: string };

  beforeAll(async () => {
    pool = await createCleanPool();
    await runMigrations(pool);
    db = createDb(pool);
    const context = buildTestApp({}, { db, clock: fixedClock(START) });
    await context.modules.seed.service.seed();
    await context.modules.maintenance.run();
    const completed = await pool.query<{ id: string; patient_id: string }>(
      "select id, patient_id from bookings where kind = 'appointment' and status = 'completed' order by starts_at limit 1",
    );
    appointmentId = completed.rows[0]?.id ?? '';
    patientId = completed.rows[0]?.patient_id ?? '';
    const other = await pool.query<{ id: string }>(
      "select u.id from users u join user_roles r on r.user_id = u.id where r.role = 'patient' and u.id <> $1 limit 1",
      [patientId],
    );
    otherPatientId = other.rows[0]?.id ?? '';
    const offers = await pool.query<{ unit_id: string; exam_type_id: string }>(
      "select unit_id, exam_type_id from unit_exam_offers where is_active order by unit_id, exam_type_id limit 1",
    );
    offer = { unitId: offers.rows[0]?.unit_id ?? '', examTypeId: offers.rows[0]?.exam_type_id ?? '' };
  });

  afterAll(async () => {
    await pool.end();
  });

  const newRequest = async () => {
    await pool.query('delete from exam_requests where booking_id = $1', [appointmentId]);
    const row = await pool.query<{ id: string }>(
      'insert into exam_requests (booking_id, patient_id, exam_type_id) values ($1, $2, $3) returning id',
      [appointmentId, patientId, offer.examTypeId],
    );
    return row.rows[0]?.id ?? '';
  };

  const examFor = async (owner: string, hour: number) => {
    const startsAt = new Date(Date.UTC(2027, 0, 4, hour));
    const [row] = await db
      .insert(bookings)
      .values({
        ...offer,
        kind: 'exam',
        status: 'confirmed',
        patientId: owner,
        publicCode: newPublicCode(),
        lane: 1,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 10 * 60_000),
      })
      .returning({ id: bookings.id });
    if (!row) throw new Error('The exam was not inserted');
    return row;
  };

  it('fulfils an exam request only once when two bookings race for it', async () => {
    const requestId = await newRequest();
    const first = await examFor(patientId, 10);
    const second = await examFor(patientId, 11);
    const now = new Date();
    const attempt = (bookingId: string, delayMs: number) =>
      db.transaction(async (tx) => {
        await tx.execute(sql`select pg_sleep(${delayMs / 1000})`);
        const won = await fulfilExamRequest(tx, offer.examTypeId, { id: requestId, patientId, bookingId, now });
        await tx.execute(sql`select pg_sleep(0.3)`);
        return won;
      });

    const results = await Promise.all([attempt(first.id, 0), attempt(second.id, 100)]);

    expect(results.filter(Boolean)).toHaveLength(1);
    const linked = await pool.query<{ fulfilled_booking_id: string }>(
      'select fulfilled_booking_id from exam_requests where id = $1',
      [requestId],
    );
    expect([first.id, second.id]).toContain(linked.rows[0]?.fulfilled_booking_id);
  });

  it('reopens the request when the linked exam is cancelled', async () => {
    const requestId = await newRequest();
    const first = await examFor(patientId, 12);
    const second = await examFor(patientId, 13);
    const now = new Date();
    const link = (bookingId: string) =>
      db.transaction((tx) => fulfilExamRequest(tx, offer.examTypeId, { id: requestId, patientId, bookingId, now }));

    expect(await link(first.id)).toBe(true);
    expect(await link(second.id)).toBe(false);
    await pool.query(
      "update bookings set status = 'cancelled', cancelled_at = now(), cancelled_by_role = 'system' where id = $1",
      [first.id],
    );
    expect(await link(second.id)).toBe(true);
  });

  it('keeps requests tied to the patient of the visit and to one booking each', async () => {
    const requestId = await newRequest();
    const foreign = await examFor(otherPatientId, 14);
    const own = await examFor(patientId, 15);
    const other = await pool.query<{ id: string }>('select id from exam_types where id <> $1 limit 1', [
      offer.examTypeId,
    ]);

    await expect(
      pool.query('update exam_requests set fulfilled_booking_id = $1 where id = $2', [foreign.id, requestId]),
    ).rejects.toMatchObject({ code: '23503', constraint: 'exam_requests_fulfilled_booking_fkey' });
    await expect(
      pool.query('insert into exam_requests (booking_id, patient_id, exam_type_id) values ($1, $2, $3)', [
        appointmentId,
        otherPatientId,
        other.rows[0]?.id,
      ]),
    ).rejects.toMatchObject({ code: '23503', constraint: 'exam_requests_booking_fkey' });
    await pool.query('update exam_requests set fulfilled_booking_id = $1 where id = $2', [own.id, requestId]);
    await expect(
      pool.query('insert into exam_requests (booking_id, patient_id, exam_type_id) values ($1, $2, $3)', [
        appointmentId,
        patientId,
        offer.examTypeId,
      ]),
    ).rejects.toMatchObject({ code: '23505', constraint: 'exam_requests_booking_exam_type_key' });
  });

  it.each([
    [{ plan: ' ' }, 'clinical_notes_plan_check'],
    [{ findings: 'x'.repeat(4001) }, 'clinical_notes_findings_check'],
    [{}, 'clinical_notes_present_check'],
  ])('rejects the clinical note %#: %s', async (values, constraint) => {
    const note = values as { plan?: string; findings?: string };
    await expect(
      pool.query('insert into clinical_notes (booking_id, plan, findings) values ($1, $2, $3)', [
        appointmentId,
        note.plan ?? null,
        note.findings ?? null,
      ]),
    ).rejects.toMatchObject({ code: '23514', constraint });
  });
});
