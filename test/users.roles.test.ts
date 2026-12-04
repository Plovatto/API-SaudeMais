import { Writable } from 'node:stream';
import { sql } from 'drizzle-orm';
import { Router } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '@/app.js';
import { createLogger } from '@/config/create-logger.js';
import { rateLimit } from 'express-rate-limit';
import { createRequireRole } from '@/middleware/auth.js';
import { rateLimitDefaults } from '@/middleware/rate-limit.js';
import { MailQueue } from '@/mail/index.js';
import { createModules } from '@/modules/index.js';
import { EXAMPLE_PATIENT } from '@/modules/seed/seed.data.js';
import { TEST_CORS_ORIGIN } from './support/build-test-app.js';
import { createTestDb } from './support/create-test-db.js';
import { fixedClock } from './support/fixed-clock.js';
import { MemoryMailer } from './support/memory-mailer.js';
import { as, createPatient, login, START } from './support/users.js';

const ADMIN = { email: 'admin@saudemais.test', password: 'admin-segura-123' };

async function buildRolesApp() {
  const db = await createTestDb();
  const silent = new Writable({ write: (_chunk, _encoding, callback) => callback() });
  const logger = createLogger({ NODE_ENV: 'test', LOG_LEVEL: 'silent' }, silent);
  const modules = createModules({
    db,
    mail: new MailQueue(new MemoryMailer(), logger),
    appUrl: 'https://app.saudemais.test',
    clock: fixedClock(START),
    policy: { idleHours: 12, maxDays: 7, maxSessionsPerUser: 10 },
  });
  const probe = Router();
  const probeLimit = rateLimit({ ...rateLimitDefaults, windowMs: 60_000, limit: 100 });
  probe.get('/probe/admin', probeLimit, modules.users.requireAuth, createRequireRole('admin'), (_req, res) => {
    res.json({ ok: true });
  });
  const app = createApp({
    config: { NODE_ENV: 'test', CORS_ORIGIN: TEST_CORS_ORIGIN, TRUST_PROXY_HOPS: 0 },
    logger,
    routers: [...modules.routers, probe],
  });
  return { app, db, users: modules.users };
}

const tokenOf = async (app: Parameters<typeof login>[0], email: string, password: string) =>
  ((await login(app, { email, password }).expect(200)).body as { token: string }).token;

describe('role authorization', () => {
  it('refuses a request without a session', async () => {
    const { app } = await buildRolesApp();

    expect((await request(app).get('/probe/admin')).status).toBe(401);
  });

  it('refuses an account without the required role', async () => {
    const { app, users } = await buildRolesApp();
    const token = await createPatient({ auth: users.service }, 'ana.silva@email.com');

    const response = await request(app).get('/probe/admin').set(as(token));

    expect(response.status).toBe(403);
    expect(response.body).toEqual({ message: 'Você não tem acesso a esta área.', code: 'FORBIDDEN' });
  });

  it('lets the initial admin in', async () => {
    const { app, users } = await buildRolesApp();
    await users.bootstrap(ADMIN);
    const token = await tokenOf(app, ADMIN.email, ADMIN.password);

    const response = await request(app).get('/probe/admin').set(as(token));

    expect(response.status).toBe(200);
  });
});

describe('initial accounts', () => {
  it('creates only the admin, as patient and admin', async () => {
    const { db, users } = await buildRolesApp();

    await users.bootstrap(ADMIN);

    const rows = await db.execute<{ email: string; roles: string[] }>(sql`
      select email, array(select role from user_roles where user_id = users.id order by role) as roles
      from users order by email
    `);
    expect(rows.rows).toEqual([{ email: ADMIN.email, roles: ['admin', 'patient'] }]);
  });

  it('refuses to promote an existing account whose password does not match', async () => {
    const { db, users } = await buildRolesApp();
    await createPatient({ auth: users.service }, ADMIN.email);

    await expect(users.bootstrap(ADMIN)).rejects.toThrow(/password does not match/);
    const rows = await db.execute<{ total: number }>(
      sql`select count(*)::int as total from user_roles where role = 'admin'`,
    );
    expect(rows.rows[0]?.total).toBe(0);
  });

  it('can run on every start without duplicating accounts, and promotes an existing account that proves its password', async () => {
    const { db, users } = await buildRolesApp();
    await users.service.ensureAccount({ fullName: 'Ana Maria Silva', ...ADMIN, roles: ['patient'] });

    await users.bootstrap(ADMIN);
    await users.bootstrap(ADMIN);

    const rows = await db.execute<{ total: number; roles: string[] }>(sql`
      select count(*)::int as total,
        array(select role from user_roles join users u on u.id = user_id where u.email = ${ADMIN.email} order by role) as roles
      from users
    `);
    expect(rows.rows[0]).toEqual({ total: 1, roles: ['admin', 'patient'] });
  });

  it('never gives admin back to the configured account after it was revoked', async () => {
    const { db, users } = await buildRolesApp();
    await users.bootstrap(ADMIN);
    await db.execute(sql`
      delete from user_roles where role = 'admin' and user_id = (select id from users where email = ${ADMIN.email})
    `);

    await users.bootstrap(ADMIN);

    const rows = await db.execute<{ total: number }>(
      sql`select count(*)::int as total from user_roles where role = 'admin'`,
    );
    expect(rows.rows[0]?.total).toBe(0);
  });

  it('never creates the configured admin again once its account is gone', async () => {
    const { db, users } = await buildRolesApp();
    await users.bootstrap(ADMIN);
    await db.execute(sql`delete from users where email = ${ADMIN.email}`);

    await users.bootstrap(ADMIN);

    const rows = await db.execute<{ total: number }>(sql`select count(*)::int as total from users`);
    expect(rows.rows[0]?.total).toBe(0);
  });

  it('leaves a database that already has an admin alone, even when the configured password does not match', async () => {
    const { db, users } = await buildRolesApp();
    await createPatient({ auth: users.service }, 'outra.admin@email.com');
    await createPatient({ auth: users.service }, ADMIN.email);
    await db.execute(sql`
      insert into user_roles (user_id, role, granted_at)
      select id, 'admin', now() from users where email = 'outra.admin@email.com'
    `);

    await expect(users.bootstrap(ADMIN)).resolves.toBeUndefined();

    const rows = await db.execute<{ email: string }>(sql`
      select u.email from user_roles r join users u on u.id = r.user_id where r.role = 'admin'
    `);
    expect(rows.rows).toEqual([{ email: 'outra.admin@email.com' }]);
  });

  it('skips the admin when none is configured', async () => {
    const { db, users } = await buildRolesApp();

    await users.bootstrap(undefined);

    const rows = await db.execute<{ email: string }>(sql`select email from users`);
    expect(rows.rows).toEqual([]);
  });
});

describe('example patient', () => {
  it('keeps the session limit and remembers sessions like any other account', async () => {
    const { app, db, users } = await buildRolesApp();
    await users.service.ensureAccount(EXAMPLE_PATIENT);
    const { email, password } = EXAMPLE_PATIENT;
    let expiresAt = '';
    for (let attempt = 0; attempt < 11; attempt += 1) {
      const response = await login(app, { email, password, remember: true }).expect(200);
      expiresAt = (response.body as { expiresAt: string }).expiresAt;
    }

    const total = await db.execute<{ total: number }>(sql`select count(*)::int as total from sessions`);

    expect(total.rows[0]?.total).toBe(10);
    expect(expiresAt).toBe(new Date(START.getTime() + 7 * 86_400_000).toISOString());
  });
});
