import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '@/database/migrate.js';
import { createDb } from '@/database/pg-client.js';
import { buildTestApp } from '../test/support/build-test-app.js';
import { as, cpfFor, registerAndLogin, registration, takeVerificationToken } from '../test/support/users.js';
import { createCleanPool } from './support/pg-test-pool.js';

describe('patient identity on PostgreSQL', () => {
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

  const idOf = async (email: string) => {
    const { rows } = await pool.query<{ id: string }>('select id from users where email = $1', [email]);
    return rows[0]?.id;
  };

  it.each([
    ['letters', '5299822472a'],
    ['ten digits', '5299822472'],
    ['punctuation', '529.982.247-25'],
    ['repeated digits', '11111111111'],
  ])('refuses a CPF with %s in users and in pending sign-ups', async (_case, cpf) => {
    const email = `cpf.${cpf.length}.${cpf.slice(-2)}@email.com`;
    await registerAndLogin(context.app, {}, { email });

    await expect(pool.query('update users set cpf = $2 where id = $1', [await idOf(email), cpf])).rejects.toMatchObject({
      constraint: 'users_cpf_check',
    });
    await expect(
      pool.query(
        `insert into pending_sign_ups (email, full_name, cpf, sex, birth_date, password_hash, terms_version, token_hash, expires_at)
         values ('x@email.com', 'Pessoa', $1, 'female', '1990-01-01', 'x', 'v1', repeat('a', 64), now() + interval '1 day')`,
        [cpf],
      ),
    ).rejects.toMatchObject({ constraint: 'pending_sign_ups_cpf_check' });
  });

  it('refuses an unknown sex and a birth date before 1900, and requires them in pending sign-ups', async () => {
    const email = 'sexo@email.com';
    await registerAndLogin(context.app, {}, { email });
    const id = await idOf(email);

    await expect(pool.query("update users set sex = 'other' where id = $1", [id])).rejects.toMatchObject({
      constraint: 'users_sex_check',
    });
    await expect(pool.query("update users set birth_date = '1899-12-31' where id = $1", [id])).rejects.toMatchObject({
      constraint: 'users_birth_date_check',
    });
    await expect(
      pool.query(
        `insert into pending_sign_ups (email, full_name, cpf, sex, birth_date, password_hash, terms_version, token_hash, expires_at)
         values ('y@email.com', 'Pessoa', '52998224725', null, '1990-01-01', 'x', 'v1', repeat('b', 64), now() + interval '1 day')`,
      ),
    ).rejects.toMatchObject({ code: '23502' });
  });

  it('keeps each CPF with one account', async () => {
    const first = 'dono@email.com';
    const second = 'outro.dono@email.com';
    await registerAndLogin(context.app, {}, { email: first });
    await registerAndLogin(context.app, {}, { email: second });

    await expect(
      pool.query('update users set cpf = $2 where id = $1', [await idOf(second), cpfFor(first)]),
    ).rejects.toMatchObject({ constraint: 'users_cpf_key' });
  });

  it('never keeps a CPF or a sex on an anonymized row', async () => {
    const email = 'anonima@email.com';
    const token = await registerAndLogin(context.app, {}, { email });
    await request(context.app)
      .post('/api/me/deletion')
      .set(as(token))
      .send({ currentPassword: 'senha-segura-123', confirmation: 'EXCLUIR' })
      .expect(204);
    const { rows } = await pool.query<{ id: string }>(
      'select id from users where anonymized_at is not null and cpf is null and sex is null',
    );
    const id = rows[0]?.id;

    await expect(pool.query('update users set cpf = $2 where id = $1', [id, cpfFor(email)])).rejects.toMatchObject({
      constraint: 'users_anonymized_check',
    });
    await expect(pool.query("update users set sex = 'male' where id = $1", [id])).rejects.toMatchObject({
      constraint: 'users_anonymized_check',
    });
  });

  it('confirms only one of two sign-ups with the same CPF confirmed at once', async () => {
    const cpf = '52998224725';
    await request(context.app).post('/api/users/register').send(registration({ email: 'a.corrida@email.com', cpf }));
    await request(context.app).post('/api/users/register').send(registration({ email: 'b.corrida@email.com', cpf }));
    const tokens = [
      await takeVerificationToken(context, 'a.corrida@email.com'),
      await takeVerificationToken(context, 'b.corrida@email.com'),
    ];

    const answers = await Promise.all(
      tokens.map((token) => request(context.app).post('/api/users/verify-email').send({ token })),
    );

    expect(answers.map(({ status }) => status).sort()).toEqual([200, 400]);
    const { rows } = await pool.query<{ total: number }>('select count(*)::int as total from users where cpf = $1', [cpf]);
    expect(rows[0]?.total).toBe(1);
  });

  it('saves a free CPF for only one of two accounts racing for it', async () => {
    const cpf = '11144477735';
    const tokens = await Promise.all(
      ['c.corrida@email.com', 'd.corrida@email.com'].map(async (email) => {
        const token = await registerAndLogin(context.app, {}, { email });
        await pool.query('update users set cpf = null where email = $1', [email]);
        return token;
      }),
    );

    const answers = await Promise.all(
      tokens.map((token) => request(context.app).patch('/api/me').set(as(token)).send({ cpf })),
    );

    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(answers.find(({ status }) => status === 409)?.body).toMatchObject({ code: 'CPF_UNAVAILABLE' });
  });
});
