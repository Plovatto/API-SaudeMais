import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '@/database/migrate.js';
import { createDb } from '@/database/pg-client.js';
import { buildTestApp } from '../test/support/build-test-app.js';
import { registerSchema } from '@/modules/users/user.model.js';
import { createSessionToken } from '@/modules/users/user.token.js';
import { cpfFor, newRequestKey, registerAndVerify, registration } from '../test/support/users.js';
import { createCleanPool } from './support/pg-test-pool.js';

describe('users on PostgreSQL', () => {
  let pool: pg.Pool;
  let context: ReturnType<typeof buildTestApp>;

  beforeAll(async () => {
    pool = await createCleanPool();
    await runMigrations(pool);
    context = buildTestApp({}, { db: createDb(pool) });
  });

  afterAll(async () => {
    await pool.end();
  });

  it('sends one e-mail and keeps both requests when the same address signs up twice at once', async () => {
    const signUp = (email: string) =>
      context.modules.signUp.service.register(
        registerSchema.parse(registration({ email })),
        null,
        'pt',
        newRequestKey().requestKeyHash,
      );

    await Promise.all([signUp('carla@email.com'), signUp('CARLA@email.com')]);
    await context.mail.drain();

    const { rows } = await pool.query<{ total: number }>(
      "select count(*)::int as total from pending_sign_ups where email = 'carla@email.com'",
    );
    expect(rows[0]?.total).toBe(2);
    expect(context.mailer.sent.filter(({ to }) => to === 'carla@email.com')).toHaveLength(1);
  });

  it('gives the account the language of the link that won when two are confirmed at once', async () => {
    const links = [
      { ...createSessionToken(), locale: 'pt' },
      { ...createSessionToken(), locale: 'en' },
    ];
    for (const { tokenHash, locale } of links) {
      await pool.query(
        `insert into pending_sign_ups (email, full_name, password_hash, terms_version, token_hash, locale, expires_at, cpf, sex, birth_date)
         values ('diana@email.com', 'Diana Prado', 'x', '2026-11-13', $1, $2, now() + interval '1 day', $3, 'female', '1990-01-01')`,
        [tokenHash, locale, cpfFor('diana@email.com')],
      );
    }

    const responses = await Promise.all(
      links.map(({ token }) => request(context.app).post('/api/users/verify-email').send({ token })),
    );

    const winner = links[responses.findIndex(({ status }) => status === 200)];
    const { rows } = await pool.query<{ locale: string }>("select locale from users where email = 'diana@email.com'");
    expect(rows).toEqual([{ locale: winner?.locale }]);
  });

  it('refuses a language the system does not offer', async () => {
    await expect(pool.query("update users set locale = 'es' where email = 'diana@email.com'")).rejects.toThrow(
      /users_locale_check/,
    );
  });

  it('starts every account as an automatic language and refuses a manual choice without a language', async () => {
    const { rows } = await pool.query<{ locale_chosen: boolean }>(
      "select locale_chosen from users where email = 'diana@email.com'",
    );
    expect(rows).toEqual([{ locale_chosen: false }]);
    await expect(
      pool.query("update users set locale = null, locale_chosen = true where email = 'diana@email.com'"),
    ).rejects.toThrow(/users_locale_chosen_check/);
    await pool.query("update users set locale = 'en', locale_chosen = true where email = 'diana@email.com'");
    await expect(pool.query("update users set locale = null where email = 'diana@email.com'")).rejects.toThrow(
      /users_locale_chosen_check/,
    );
  });

  it('creates one account when two links of the same e-mail are confirmed at once', async () => {
    const links = [createSessionToken(), createSessionToken()];
    for (const { tokenHash } of links) {
      await pool.query(
        `insert into pending_sign_ups (email, full_name, password_hash, terms_version, token_hash, expires_at, cpf, sex, birth_date)
         values ('bruna@email.com', 'Bruna Lima', 'x', '2026-11-13', $1, now() + interval '1 day', $2, 'female', '1990-01-01')`,
        [tokenHash, cpfFor('bruna@email.com')],
      );
    }

    const responses = await Promise.all(
      links.map(({ token }) => request(context.app).post('/api/users/verify-email').send({ token })),
    );

    expect(responses.map(({ status }) => status).sort()).toEqual([200, 400]);
    const { rows } = await pool.query<{ users: number; pending: number }>(`
      select (select count(*)::int from users where email = 'bruna@email.com') as users,
        (select count(*)::int from pending_sign_ups where email = 'bruna@email.com') as pending
    `);
    expect(rows[0]).toEqual({ users: 1, pending: 0 });
  });

  it('generates time-ordered ids and keeps updated_at current', async () => {
    const id = await registerAndVerify(context.app, { email: 'davi@email.com' });

    await pool.query("update users set full_name = 'Davi Souza' where id = $1", [id]);
    const row = await pool.query<{ version: string; touched: boolean }>(
      'select substr(id::text, 15, 1) as version, updated_at > created_at as touched from users where id = $1',
      [id],
    );

    expect(row.rows[0]).toEqual({ version: '7', touched: true });
  });
});
