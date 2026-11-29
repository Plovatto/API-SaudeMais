import type pg from 'pg';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '@/database/migrate.js';
import { createDb } from '@/database/pg-client.js';
import { buildTestApp } from '../test/support/build-test-app.js';
import { seedWithoutSampleBookings } from '../test/support/doctors.js';
import { as, login, signUp } from '../test/support/users.js';
import { createCleanPool } from './support/pg-test-pool.js';

const ADMIN = { email: 'admin@saudemais.test', password: 'admin-segura-123' };
const PATIENT = 'aviso.pg@email.com';

describe('announcements on PostgreSQL', () => {
  let pool: pg.Pool;
  let context: ReturnType<typeof buildTestApp>;
  let admin: string;
  let units: string[];

  beforeEach(async () => {
    pool = await createCleanPool();
    await runMigrations(pool);
    context = buildTestApp({}, { db: createDb(pool) });
    await seedWithoutSampleBookings(context.modules);
    await context.modules.users.bootstrap(ADMIN);
    admin = ((await login(context.app, ADMIN).expect(200)).body as { token: string }).token;
    units = (await pool.query<{ id: string }>('select id from units order by name')).rows.map(({ id }) => id);
  });

  afterEach(async () => {
    await pool.end();
  });

  const create = async (body: object = {}) =>
    (
      (
        await request(context.app)
          .post('/api/admin/announcements')
          .set(as(admin))
          .send({ title: 'Aviso', body: 'Texto do aviso.', audienceRoles: ['patient'], ...body })
          .expect(201)
      ).body as { id: string }
    ).id;

  const total = async (table: string) =>
    (await pool.query<{ total: number }>(`select count(*)::int as total from ${table}`)).rows[0]?.total;

  it('keeps one view and one dismissal when two devices act at the same time', async () => {
    const ids = [await create(), await create({ severity: 'critical' })];
    const first = await signUp(context.app, PATIENT);
    const second = ((await login(context.app, { email: PATIENT }).expect(200)).body as { token: string }).token;
    const list = (token: string) => request(context.app).get('/api/announcements?role=patient').set(as(token));
    const dismiss = (token: string) =>
      request(context.app).put(`/api/announcements/${ids[0] ?? ''}/dismissal`).set(as(token));

    const listed = await Promise.all([list(first), list(second), list(first), list(second)]);
    const dismissed = await Promise.all([dismiss(first), dismiss(second)]);

    expect(listed.map(({ status }) => status)).toEqual([200, 200, 200, 200]);
    expect(dismissed.map(({ status }) => status)).toEqual([204, 204]);
    expect(await total('announcement_views')).toBe(2);
    expect(await total('announcement_dismissals')).toBe(1);
  });

  it('ends with one of the audiences when two admins change it at the same time', async () => {
    const id = await create();
    const patch = (audienceUnitIds: string[]) =>
      request(context.app).patch(`/api/admin/announcements/${id}`).set(as(admin)).send({ audienceUnitIds });

    const responses = await Promise.all([patch(units), patch(units.slice(0, 1))]);

    expect(responses.map(({ status }) => status)).toEqual([200, 200]);
    const { rows } = await pool.query<{ unit_id: string }>(
      'select unit_id from announcement_units where announcement_id = $1 order by unit_id',
      [id],
    );
    expect([units.length, 1]).toContain(rows.length);
  });

  it('keeps a targeted unit from being deleted', async () => {
    const { rows } = await pool.query<{ id: string }>(
      "insert into units (name, address, phone) values ('Unidade Aviso', 'Rua do Aviso, 10', '+5511999990000') returning id",
    );
    const unit = rows[0]?.id ?? '';
    await create({ audienceUnitIds: [unit] });

    await expect(pool.query('delete from units where id = $1', [unit])).rejects.toMatchObject({
      constraint: 'announcement_units_unit_id_fkey',
    });
  });
});
