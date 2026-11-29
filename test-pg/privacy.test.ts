import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '@/database/migrate.js';
import { createDb } from '@/database/pg-client.js';
import { buildTestApp } from '../test/support/build-test-app.js';
import { as, login, registerAndLogin } from '../test/support/users.js';
import { createCleanPool } from './support/pg-test-pool.js';

describe('account deletion on PostgreSQL', () => {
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

  const deleteAccount = (token: string) =>
    request(context.app)
      .post('/api/me/deletion')
      .set(as(token))
      .send({ currentPassword: 'senha-segura-123', confirmation: 'EXCLUIR' });

  it('anonymizes once and sends one farewell when the same account is deleted twice at once', async () => {
    const email = 'dupla@email.com';
    const first = await registerAndLogin(context.app, {}, { email });
    const second = ((await login(context.app, { email }).expect(200)).body as { token: string }).token;

    const responses = await Promise.all([deleteAccount(first), deleteAccount(second)]);
    await context.mail.drain();

    expect(responses.map(({ status }) => status).sort()).toEqual([204, 401]);
    const { rows } = await pool.query<{ total: number }>(
      "select count(*)::int as total from audit_logs where action = 'user.anonymized'",
    );
    expect(rows[0]?.total).toBe(1);
    expect(context.mailer.sent.filter(({ to, subject }) => to === email && subject.includes('excluída'))).toHaveLength(1);
  });

  it('refuses to bring an anonymized row back to life or give it a real e-mail', async () => {
    const email = 'travada@email.com';
    const token = await registerAndLogin(context.app, {}, { email });
    await deleteAccount(token).expect(204);
    const { rows } = await pool.query<{ id: string }>(
      "select id from users where email like 'deleted-%@anonymized.invalid' and anonymized_at is not null limit 1",
    );
    const id = rows[0]?.id;

    await expect(pool.query('update users set deactivated_at = null where id = $1', [id])).rejects.toMatchObject({
      constraint: 'users_anonymized_check',
    });
    await expect(pool.query('update users set email = $2 where id = $1', [id, email])).rejects.toMatchObject({
      constraint: 'users_anonymized_check',
    });
    await expect(pool.query("update users set phone = '+5511987654321' where id = $1", [id])).rejects.toMatchObject({
      constraint: 'users_anonymized_check',
    });
  });
});
