import { createHash } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { expect, vi } from 'vitest';
import type { Database } from '@/database/pg-client.js';
import { formatCpf, withCheckDigits } from '@/lib/cpf.js';
import { users } from '@/database/schema/users.js';
import type { ModulesDeps } from '@/modules/index.js';
import { loginSchema, normalizeEmail } from '@/modules/users/user.model.js';
import type { PatientIdentity } from '@/modules/users/user.repository.js';
import type { UserService } from '@/modules/users/user.service.js';
import { createSessionToken } from '@/modules/users/user.token.js';
import { buildTestApp, mailboxOf, type Mailbox } from './build-test-app.js';
import { createTestDb } from './create-test-db.js';
import { fixedClock } from './fixed-clock.js';

export const START = new Date('2026-11-20T12:00:00.000Z');
export const HOUR = 3_600_000;

export const as = (token: string) => ({ Authorization: `Bearer ${token}` });

export const anyText = expect.any(String) as unknown;

export async function buildUsersApp(deps: Partial<ModulesDeps> = {}) {
  const db = await createTestDb();
  const clock = fixedClock(START);
  const { app, modules, mailer, mail } = buildTestApp({}, { db, clock, ...deps });
  return { app, db, clock, modules, mailer, mail, auth: modules.users.service };
}

export function cpfFor(seed: string): string {
  const base = BigInt(`0x${createHash('sha256').update(normalizeEmail(seed)).digest('hex').slice(0, 15)}`);
  return withCheckDigits(String(base % 900_000_000n + 100_000_000n));
}

export const identityFor = (email: string): PatientIdentity => ({
  cpf: cpfFor(email),
  sex: 'female',
  birthDate: '1986-03-12',
});

export function registration(overrides: Record<string, unknown> = {}) {
  const email = typeof overrides.email === 'string' ? overrides.email : 'ana.silva@email.com';
  return {
    fullName: 'Ana Maria Silva',
    email: 'ana.silva@email.com',
    phone: '(11) 98765-4321',
    cpf: formatCpf(cpfFor(email)),
    sex: 'female',
    birthDate: '1986-03-12',
    password: 'senha-segura-123',
    passwordConfirmation: 'senha-segura-123',
    acceptTerms: true,
    ...overrides,
  };
}

type App = Awaited<ReturnType<typeof buildUsersApp>>['app'];

const linkTokenIn = (text: string | undefined) => /#token=([A-Za-z0-9_-]{43})/.exec(text ?? '')?.[1];

export async function nextResetToken({ mail, mailer }: Mailbox, send: () => PromiseLike<unknown>): Promise<string> {
  const before = mailer.sent.length;
  await send();
  return vi.waitFor(async () => {
    await mail.drain();
    const token = linkTokenIn(mailer.sent.at(before)?.text);
    if (!token) throw new Error('No reset link was sent');
    return token;
  });
}

export function takeVerificationToken({ mail, mailer }: Mailbox, email: string): Promise<string> {
  return vi.waitFor(async () => {
    await mail.drain();
    const index = mailer.sent.findIndex(({ to, text }) => to === email && text.includes('/confirmar-email#token='));
    const token = linkTokenIn(mailer.sent[index]?.text);
    if (!token) throw new Error('No verification link was sent');
    mailer.sent.splice(index, 1);
    return token;
  });
}

export function newRequestKey(): { requestKey: string; requestKeyHash: string } {
  const { token, tokenHash } = createSessionToken();
  return { requestKey: token, requestKeyHash: tokenHash };
}

export async function requestSignUp(app: App, account: Record<string, unknown> = {}): Promise<string> {
  const response = await request(app).post('/api/users/register').send(registration(account)).expect(202);
  return (response.body as { requestKey: string }).requestKey;
}

export function verifyEmail(app: App, token: string, requestKey?: string) {
  return request(app)
    .post('/api/users/verify-email')
    .send({ token, ...(requestKey !== undefined && { requestKey }) });
}

export async function registerAndVerify(app: App, account: Record<string, unknown> = {}) {
  const email = normalizeEmail(String(registration(account).email));
  const requestKey = await requestSignUp(app, account);
  const token = await takeVerificationToken(mailboxOf(app), email);
  const verified = (await verifyEmail(app, token, requestKey).expect(200)).body as {
    token: string;
    user: { id: string };
  };
  await request(app).post('/api/users/logout').set(as(verified.token)).expect(204);
  return verified.user.id;
}

export function login(app: App, body: Record<string, unknown> = {}) {
  return request(app)
    .post('/api/users/login')
    .send({
      email: 'ana.silva@email.com',
      password: 'senha-segura-123',
      ...body,
    });
}

export async function registerAndLogin(
  app: App,
  body: Record<string, unknown> = {},
  account: Record<string, unknown> = {},
) {
  await registerAndVerify(app, account);
  const response = await login(app, { email: registration(account).email, ...body }).expect(200);
  return (response.body as { token: string }).token;
}

export function signUp(app: App, email: string, fullName = 'Paciente de Teste') {
  return registerAndLogin(app, {}, { email, fullName });
}

export async function createPatient({ auth }: { auth: UserService }, email: string) {
  await auth.ensureAccount({
    fullName: registration().fullName,
    email,
    password: registration().password,
    roles: ['patient'],
    identity: identityFor(email),
  });
  const credentials = loginSchema.parse({ email, password: registration().password });
  return (await auth.login(credentials, { ip: null, userAgent: null })).token;
}

export async function createAdmin(context: { auth: UserService; db: Database }, email: string) {
  const token = await createPatient(context, email);
  await context.db.execute(sql`
    update user_roles set role = 'admin'
    where role = 'patient' and user_id = (select id from users where email = ${email})
  `);
  return token;
}

export const ADMIN_CREDENTIALS = { email: 'admin@saudemais.test', password: 'admin-segura-123' };

export async function buildAdminApp(deps: Partial<ModulesDeps> = {}) {
  const context = await buildUsersApp(deps);
  await context.modules.users.bootstrap(ADMIN_CREDENTIALS);
  const body = (await login(context.app, ADMIN_CREDENTIALS).expect(200)).body as { token: string; user: { id: string } };
  return { ...context, admin: { token: body.token, id: body.user.id } };
}

export async function userIdOf(db: Database, email: string): Promise<string> {
  const [row] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
  if (!row) throw new Error(`${email} does not exist`);
  return row.id;
}
