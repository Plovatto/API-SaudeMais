import type pg from 'pg';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '@/database/migrate.js';
import { createDb } from '@/database/pg-client.js';
import { buildTestApp } from '../test/support/build-test-app.js';
import { seedWithoutSampleBookings } from '../test/support/doctors.js';
import { fixedClock } from '../test/support/fixed-clock.js';
import { insertAppointment } from '../test/support/report-bookings.js';
import { as, signUp, START } from '../test/support/users.js';
import { createCleanPool } from './support/pg-test-pool.js';

const EMAIL = 'avaliacao@email.com';
const STARTS_AT = '2026-11-18T13:00:00Z';

describe('visit ratings on PostgreSQL', () => {
  let pool: pg.Pool;
  let context: ReturnType<typeof buildTestApp>;
  let token: string;
  let bookingId: string;

  beforeEach(async () => {
    pool = await createCleanPool();
    await runMigrations(pool);
    const db = createDb(pool);
    context = buildTestApp({}, { db, clock: fixedClock(START) });
    await seedWithoutSampleBookings(context.modules);
    token = await signUp(context.app, EMAIL);
    await insertAppointment(db, STARTS_AT, 'completed', { email: EMAIL, doctor: 'Dra. Ana Ferreira' });
    const rows = await pool.query<{ id: string }>('select id from bookings where starts_at = $1', [STARTS_AT]);
    bookingId = rows.rows[0]?.id ?? '';
  });

  afterEach(async () => {
    await pool.end();
  });

  const rate = (score: number) =>
    request(context.app).post(`/api/patient/bookings/${bookingId}/rating`).set(as(token)).send({ score });

  it('keeps only one of several simultaneous ratings for the same booking', async () => {
    const responses = await Promise.all([rate(5), rate(4), rate(3), rate(2)]);

    expect(responses.map((response) => response.status).sort()).toEqual([201, 409, 409, 409]);
    expect(responses.filter((response) => response.status === 409).map((response) => (response.body as { code: string }).code)).toEqual([
      'ALREADY_RATED',
      'ALREADY_RATED',
      'ALREADY_RATED',
    ]);
    const stored = await pool.query<{ total: number }>('select count(*)::int as total from visit_ratings');
    expect(stored.rows[0]?.total).toBe(1);
  });

  it('enforces the score, tags, comment and immutability in the database', async () => {
    const insert = (values: string, params: unknown[]) =>
      pool.query(`insert into visit_ratings (booking_id, score, tags, comment, comment_source_locale) values ${values}`, [
        bookingId,
        ...params,
      ]);

    await expect(insert('($1, $2, $3, null, null)', [6, '{}'])).rejects.toMatchObject({ constraint: 'visit_ratings_score_check' });
    await expect(insert('($1, $2, $3, null, null)', [5, '{price}'])).rejects.toMatchObject({ constraint: 'visit_ratings_tags_check' });
    await expect(insert('($1, $2, $3, null, null)', [5, '{{clarity}}'])).rejects.toMatchObject({ constraint: 'visit_ratings_tags_check' });
    await expect(insert('($1, $2, $3, $4, null)', [5, '{}', ' '])).rejects.toMatchObject({ constraint: 'visit_ratings_comment_check' });
    await expect(insert('($1, $2, $3, null, $4)', [5, '{}', 'pt'])).rejects.toMatchObject({
      constraint: 'visit_ratings_source_locales_check',
    });
    await insert('($1, $2, $3, $4, $5)', [5, '{clarity}', 'Ótimo.', 'pt']);
    await expect(pool.query('update visit_ratings set score = 1')).rejects.toMatchObject({ code: '23001' });
  });

  it('removes the rating and its machine translations together with the booking', async () => {
    await rate(5).expect(201);
    await pool.query(
      `insert into content_translations (entity_type, entity_id, field, locale, text, origin, source_locale, source_hash, glossary_hash)
       values ('visit_rating', $1, 'comment', 'en', 'Great.', 'machine', 'pt', repeat('a', 64), repeat('b', 64))`,
      [bookingId],
    );

    await pool.query('delete from booking_events where booking_id = $1', [bookingId]);
    await pool.query('delete from bookings where id = $1', [bookingId]);

    const left = await pool.query<{ ratings: number; translations: number }>(
      `select (select count(*)::int from visit_ratings) as ratings,
        (select count(*)::int from content_translations where entity_type = 'visit_rating') as translations`,
    );
    expect(left.rows[0]).toEqual({ ratings: 0, translations: 0 });
  });
});
