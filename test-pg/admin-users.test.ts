import type pg from 'pg';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '@/database/migrate.js';
import { createDb } from '@/database/pg-client.js';
import { buildTestApp } from '../test/support/build-test-app.js';
import { createSessionToken } from '@/modules/users/user.token.js';
import { as, cpfFor, registerAndVerify } from '../test/support/users.js';
import { createCleanPool } from './support/pg-test-pool.js';

const ADMIN = { email: 'admin@saudemais.test', password: 'admin-segura-123' };
const OTHER = { email: 'outra.admin@email.com', password: 'outra-senha-123' };

describe('admins on PostgreSQL', () => {
  let pool: pg.Pool;
  let context: ReturnType<typeof buildTestApp>;

  beforeEach(async () => {
    pool = await createCleanPool();
    await runMigrations(pool);
    context = buildTestApp({}, { db: createDb(pool) });
    await context.modules.users.bootstrap(ADMIN);
  });

  afterEach(async () => {
    await pool.end();
  });

  const session = async (credentials: typeof ADMIN) => {
    const body = (await request(context.app).post('/api/users/login').send(credentials).expect(200)).body as {
      token: string;
      user: { id: string };
    };
    return body;
  };

  const makeAdmin = async (token: string, email: string, password: string) => {
    const id = await registerAndVerify(context.app, { email, password, passwordConfirmation: password });
    await request(context.app)
      .post(`/api/admin/users/${id}/roles/admin`)
      .set(as(token))
      .expect(200);
    return id;
  };

  const activeAdmins = async () =>
    (
      await pool.query<{ total: number }>(
        "select count(*)::int as total from user_roles r join users u on u.id = r.user_id where r.role = 'admin' and u.deactivated_at is null",
      )
    ).rows[0]?.total;

  it('never lets one admin deactivate another while being demoted by them', async () => {
    const first = await session(ADMIN);
    const secondEmail = 'terceira.admin@email.com';
    const secondId = await makeAdmin(first.token, secondEmail, 'terceira-senha-123');
    const second = await session({ email: secondEmail, password: 'terceira-senha-123' });

    const results = await Promise.all([
      request(context.app)
        .post(`/api/admin/users/${secondId}/deactivate`)
        .set(as(first.token)),
      request(context.app)
        .delete(`/api/admin/users/${first.user.id}/roles/admin`)
        .set(as(second.token)),
    ]);

    const [winner, loser] = results.map((response) => response.status).sort();
    expect(winner).toBe(200);
    expect([401, 403, 409]).toContain(loser);
    expect(await activeAdmins()).toBe(1);
  });

  it('never lets two admins remove each other at the same time', async () => {
    const first = await session(ADMIN);
    const otherId = await registerAndVerify(context.app, {
      email: OTHER.email,
      password: OTHER.password,
      passwordConfirmation: OTHER.password,
    });
    await request(context.app)
      .post(`/api/admin/users/${otherId}/roles/admin`)
      .set(as(first.token))
      .expect(200);
    const second = await session(OTHER);

    const results = await Promise.all([
      request(context.app)
        .delete(`/api/admin/users/${otherId}/roles/admin`)
        .set(as(first.token)),
      request(context.app)
        .delete(`/api/admin/users/${first.user.id}/roles/admin`)
        .set(as(second.token)),
    ]);

    const [winner, loser] = results.map((response) => response.status).sort();
    expect(winner).toBe(200);
    expect([403, 409]).toContain(loser);
    expect(await activeAdmins()).toBe(1);
  });

  it('never lets two admins delete their own accounts at the same time', async () => {
    const first = await session(ADMIN);
    await makeAdmin(first.token, OTHER.email, OTHER.password);
    const second = await session(OTHER);
    const deleteOwnAccount = (token: string, password: string) =>
      request(context.app)
        .post('/api/me/deletion')
        .set(as(token))
        .send({ currentPassword: password, confirmation: 'EXCLUIR' });

    const results = await Promise.all([
      deleteOwnAccount(first.token, ADMIN.password),
      deleteOwnAccount(second.token, OTHER.password),
    ]);

    const [winner, loser] = results.map((response) => response.status).sort();
    expect(winner).toBe(204);
    expect([401, 409]).toContain(loser);
    expect(await activeAdmins()).toBe(1);
  });

  it('ends with one account when a link is confirmed while an admin creates the same e-mail', async () => {
    const admin = await session(ADMIN);
    const { token, tokenHash } = createSessionToken();
    await pool.query(
      `insert into pending_sign_ups (email, full_name, password_hash, terms_version, token_hash, expires_at, cpf, sex, birth_date)
       values ('disputa@email.com', 'Pessoa Pendente', 'x', '2026-11-13', $1, now() + interval '1 day', $2, 'female', '1990-01-01')`,
      [tokenHash, cpfFor('disputa@email.com')],
    );

    const [confirmed, created] = await Promise.all([
      request(context.app).post('/api/users/verify-email').send({ token }),
      request(context.app)
        .post('/api/admin/users')
        .set(as(admin.token))
        .send({ fullName: 'Pessoa Cadastrada', email: 'disputa@email.com', role: 'patient' }),
    ]);

    expect([
      [200, 409],
      [400, 201],
    ]).toContainEqual([confirmed.status, created.status]);
    const { rows } = await pool.query<{ users: number; pending: number }>(`
      select (select count(*)::int from users where email = 'disputa@email.com') as users,
        (select count(*)::int from pending_sign_ups where email = 'disputa@email.com') as pending
    `);
    expect(rows[0]).toEqual({ users: 1, pending: 0 });
  });
});
