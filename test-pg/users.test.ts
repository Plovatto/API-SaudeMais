import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '@/database/migrate.js';
import { createDb } from '@/database/pg-client.js';
import { buildTestApp } from '../test/support/build-test-app.js';
import { registerSchema } from '@/modules/users/user.model.js';
import { registerAndVerify, registration } from '../test/support/users.js';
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

  it('keeps one account and one open link when the same e-mail signs up twice at once', async () => {
    const signUp = (email: string) => context.modules.signUp.service.register(registerSchema.parse(registration({ email })));

    await Promise.all([signUp('carla@email.com'), signUp('CARLA@email.com')]);
    await context.mail.drain();

    const { rows } = await pool.query<{ users: number; open: number }>(`
      select count(distinct u.id)::int as users, count(t.id)::int as open
      from users u left join password_reset_tokens t on t.user_id = u.id and t.used_at is null and t.revoked_at is null
      where u.email = 'carla@email.com'
    `);
    expect(rows[0]).toEqual({ users: 1, open: 1 });
    expect(context.mailer.sent.filter(({ to }) => to === 'carla@email.com')).toHaveLength(1);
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
