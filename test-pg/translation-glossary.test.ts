import type pg from 'pg';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '@/database/migrate.js';
import { createDb } from '@/database/pg-client.js';
import { MAX_GLOSSARY_ENTRIES } from '@/database/schema/translation-glossary.js';
import { buildTestApp } from '../test/support/build-test-app.js';
import { as } from '../test/support/users.js';
import { createCleanPool } from './support/pg-test-pool.js';

const ADMIN = { email: 'admin@saudemais.test', password: 'admin-segura-123' };
const PATH = '/api/admin/translation-glossary';
const TERM_TAKEN = 'One of these terms is already in another glossary entry in the same language.';

describe('translation glossary on PostgreSQL', () => {
  let pool: pg.Pool;
  let context: ReturnType<typeof buildTestApp>;
  let token: string;

  beforeEach(async () => {
    pool = await createCleanPool();
    await runMigrations(pool);
    context = buildTestApp({}, { db: createDb(pool) });
    await context.modules.users.bootstrap(ADMIN);
    token = ((await request(context.app).post('/api/users/login').send(ADMIN).expect(200)).body as { token: string }).token;
  });

  afterEach(async () => {
    await pool.end();
  });

  const post = (terms: { pt: string[]; en: string[]; es: string[] }) =>
    request(context.app).post(PATH).set(as(token)).set('Accept-Language', 'en').send({ terms });

  it('keeps one entry when two admins create the same term at the same time', async () => {
    const responses = await Promise.all([
      post({ pt: ['zumbido'], en: ['tinnitus'], es: ['acúfeno'] }),
      post({ pt: ['Zumbido'], en: ['ear ringing'], es: ['zumbido de oídos'] }),
    ]);

    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
    expect(responses.find((response) => response.status === 409)?.body).toEqual({
      code: 'TERM_TAKEN',
      message: TERM_TAKEN,
      fields: { terms: TERM_TAKEN },
    });
    const { rows } = await pool.query<{ total: number }>('select count(*)::int as total from translation_glossary_entries');
    expect(rows[0]?.total).toBe(1);
  });

  it('swaps terms between two entries at the same time without a deadlock', async () => {
    const first = (await post({ pt: ['zumbido'], en: ['tinnitus'], es: ['acúfeno'] }).expect(201)).body as { id: string };
    const second = (await post({ pt: ['ruído'], en: ['noise'], es: ['ruido'] }).expect(201)).body as { id: string };
    const patch = (id: string, terms: object) =>
      request(context.app).patch(`${PATH}/${id}`).set(as(token)).set('Accept-Language', 'en').send({ terms });

    const responses = await Promise.all([
      patch(first.id, { pt: ['ruído'], en: ['noise'], es: ['ruido'] }),
      patch(second.id, { pt: ['zumbido'], en: ['tinnitus'], es: ['acúfeno'] }),
    ]);

    expect(responses.map((response) => response.status)).toEqual([409, 409]);
  });

  it('never goes over the entry limit when the last places are taken at the same time', async () => {
    await pool.query('insert into translation_glossary_entries (active) select false from generate_series(1, $1::int)', [
      MAX_GLOSSARY_ENTRIES - 1,
    ]);

    const responses = await Promise.all([
      post({ pt: ['zumbido'], en: ['tinnitus'], es: ['acúfeno'] }),
      post({ pt: ['ruído'], en: ['noise'], es: ['ruido'] }),
    ]);

    expect(responses.map((response) => response.status).sort()).toEqual([201, 422]);
    const { rows } = await pool.query<{ total: number }>('select count(*)::int as total from translation_glossary_entries');
    expect(rows[0]?.total).toBe(MAX_GLOSSARY_ENTRIES);
  });
});
