import { sql } from 'drizzle-orm';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { TERMS_VERSION } from '@/modules/users/user.service.js';
import {
  anyText,
  as,
  buildUsersApp,
  createAdmin,
  HOUR,
  login,
  nextResetToken,
  registerAndVerify,
  requestSignUp,
  takeVerificationToken,
  verifyEmail,
} from './support/users.js';

type Context = Awaited<ReturnType<typeof buildUsersApp>>;
const SECOND = 1000;
const INVALID = {
  code: 'INVALID_VERIFICATION_TOKEN',
  message: 'Este link de confirmação é inválido ou já venceu.',
  fields: { token: 'Este link de confirmação é inválido ou já venceu.' },
};

const verify = (app: Context['app'], token: string) => request(app).post('/api/users/verify-email').send({ token });

async function pendingSignUp(context?: Context, overrides: Record<string, unknown> = {}) {
  const current = context ?? (await buildUsersApp());
  const requestKey = await requestSignUp(current.app, overrides);
  const token = await takeVerificationToken(current, 'ana.silva@email.com');
  return { ...current, token, requestKey };
}

async function state(context: Context) {
  const { rows } = await context.db.execute<{ users: number; pending: number }>(sql`
    select (select count(*)::int from users where email = 'ana.silva@email.com') as users,
      (select count(*)::int from pending_sign_ups where email = 'ana.silva@email.com') as pending
  `);
  return rows[0];
}

describe('POST /api/users/verify-email', () => {
  it('creates the account from the request and opens a session shaped like the login', async () => {
    const context = await pendingSignUp();

    const response = await verifyEmail(context.app, context.token, context.requestKey);

    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toEqual({
      token: anyText,
      expiresAt: new Date(context.clock.now().getTime() + 12 * HOUR).toISOString(),
      user: {
        id: anyText,
        fullName: 'Ana Maria Silva',
        email: 'ana.silva@email.com',
        phone: '+5511987654321',
        locale: 'pt',
        localeChosen: false,
        roles: ['patient'],
      },
    });
    expect(await state(context)).toEqual({ users: 1, pending: 0 });
    const terms = await context.db.execute<{ terms_version: string }>(sql`select terms_version from terms_acceptances`);
    expect(terms.rows).toEqual([{ terms_version: TERMS_VERSION }]);
    await request(context.app)
      .get('/api/me')
      .set(as((response.body as { token: string }).token))
      .expect(200);
  });

  it('notifies the administrators once the account is created', async () => {
    const context = await pendingSignUp();
    await createAdmin(context, 'admin@email.com');

    await verify(context.app, context.token).expect(200);

    const { rows } = await context.db.execute<{ total: number }>(
      sql`select count(*)::int as total from notifications where type = 'user_registered'`,
    );
    expect(rows[0]?.total).toBe(1);
  });

  it('accepts a link only once', async () => {
    const context = await pendingSignUp();
    await verify(context.app, context.token).expect(200);

    const response = await verify(context.app, context.token);

    expect(response.status).toBe(400);
    expect(response.body).toEqual(INVALID);
  });

  it('refuses a link after 24 hours, creating nothing', async () => {
    const context = await pendingSignUp();
    context.clock.advance(24 * HOUR + SECOND);

    const response = await verify(context.app, context.token);

    expect(response.status).toBe(400);
    expect(response.body).toEqual(INVALID);
    expect((await state(context))?.users).toBe(0);
  });

  it('invalidates the other requests of the e-mail once one is confirmed', async () => {
    const context = await pendingSignUp();
    context.clock.advance(61 * SECOND);
    const second = await pendingSignUp(context);

    await verify(context.app, second.token).expect(200);

    expect((await verify(context.app, context.token)).body).toEqual(INVALID);
    expect(await state(context)).toEqual({ users: 1, pending: 0 });
  });

  it('refuses a malformed token with a field error', async () => {
    const { app } = await buildUsersApp();

    const response = await verify(app, 'curto');

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_ERROR', fields: { token: anyText } });
  });

  it('never mixes confirmation links and password reset links', async () => {
    const context = await pendingSignUp();
    await registerAndVerify(context.app, { email: 'outra@email.com' });
    const resetToken = await nextResetToken(context, () =>
      context.modules.passwordReset.service.request({ email: 'outra@email.com' }, 'pt'),
    );

    await verify(context.app, resetToken).expect(400);
    const reset = await request(context.app)
      .post('/api/password-reset/confirm')
      .send({ token: context.token, password: 'nova-senha-456', passwordConfirmation: 'nova-senha-456' });

    expect(reset.status).toBe(400);
    expect(reset.body).toMatchObject({ code: 'INVALID_RESET_TOKEN' });
    expect((await state(context))?.users).toBe(0);
  });

  it('limits attempts from the same address', async () => {
    const { app } = await buildUsersApp();
    for (let attempt = 0; attempt < 20; attempt += 1) await verify(app, 'curto').expect(400);

    const response = await verify(app, 'curto');

    expect(response.status).toBe(429);
  });
});

describe('login before confirming the e-mail', () => {
  it('answers like an unknown e-mail, even with the password of the request', async () => {
    const context = await pendingSignUp();

    const response = await login(context.app);

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ code: 'INVALID_CREDENTIALS', message: 'E-mail ou senha incorretos.' });
  });
});

describe('accounts created by the system', () => {
  it('creates the bootstrap admin and invalidates pending requests for its e-mail', async () => {
    const context = await pendingSignUp();
    const admin = { email: 'ana.silva@email.com', password: 'admin-segura-123' };

    await context.modules.users.bootstrap(admin);

    await verify(context.app, context.token).expect(400);
    await login(context.app).expect(401);
    const response = await login(context.app, admin).expect(200);
    expect(response.body).toMatchObject({ user: { roles: ['admin', 'patient'] } });
    expect(await state(context)).toEqual({ users: 1, pending: 0 });
  });
});
