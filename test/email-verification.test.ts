import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { logger } from '@/config/logger.js';
import {
  anyText,
  as,
  buildUsersApp,
  createAdmin,
  HOUR,
  login,
  nextResetToken,
  registerAndVerify,
  registration,
  takeVerificationToken,
} from './support/users.js';

type Context = Awaited<ReturnType<typeof buildUsersApp>>;
const SECOND = 1000;
const INVALID = {
  code: 'INVALID_VERIFICATION_TOKEN',
  message: 'Este link de confirmação é inválido ou já venceu. Peça um novo.',
  fields: { token: 'Este link de confirmação é inválido ou já venceu. Peça um novo.' },
};

const verify = (app: Context['app'], token: string) => request(app).post('/api/users/verify-email').send({ token });

const resend = (app: Context['app'], email = 'ana.silva@email.com') =>
  request(app).post('/api/users/verify-email/resend').send({ email });

async function pendingSignUp() {
  const context = await buildUsersApp();
  await request(context.app).post('/api/users/register').send(registration()).expect(202);
  const token = await takeVerificationToken(context, 'ana.silva@email.com');
  return { ...context, token };
}

async function verified(context: Context) {
  const { rows } = await context.db.execute<{ verified: boolean }>(
    sql`select email_verified_at is not null as verified from users where email = 'ana.silva@email.com'`,
  );
  return rows[0]?.verified;
}

async function resendDirectly(context: Context, email = 'ana.silva@email.com') {
  await context.modules.signUp.service.resend({ email });
  await context.mail.drain();
  return context.mailer.sent.length;
}

describe('POST /api/users/verify-email', () => {
  it('confirms the e-mail and opens a session shaped like the login', async () => {
    const context = await pendingSignUp();

    const response = await verify(context.app, context.token);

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
        roles: ['patient'],
      },
    });
    expect(await verified(context)).toBe(true);
    await request(context.app)
      .get('/api/me')
      .set(as((response.body as { token: string }).token))
      .expect(200);
  });

  it('notifies the administrators once the e-mail is confirmed', async () => {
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

  it('refuses a link after 24 hours', async () => {
    const context = await pendingSignUp();
    context.clock.advance(24 * HOUR + SECOND);

    const response = await verify(context.app, context.token);

    expect(response.status).toBe(400);
    expect(response.body).toEqual(INVALID);
    expect(await verified(context)).toBe(false);
  });

  it('refuses a malformed token with a field error', async () => {
    const { app } = await buildUsersApp();

    const response = await verify(app, 'curto');

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_ERROR', fields: { token: anyText } });
  });

  it('never lets a confirmation link reset the password', async () => {
    const context = await pendingSignUp();

    const response = await request(context.app)
      .post('/api/password-reset/confirm')
      .send({ token: context.token, password: 'nova-senha-456', passwordConfirmation: 'nova-senha-456' });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'INVALID_RESET_TOKEN' });
    expect(await verified(context)).toBe(false);
  });

  it('never takes a password reset link as a confirmation, but resetting the password proves ownership', async () => {
    const context = await pendingSignUp();
    context.clock.advance(31 * SECOND);
    const resetToken = await nextResetToken(context, () =>
      context.modules.passwordReset.service.request({ email: 'ana.silva@email.com' }),
    );

    await verify(context.app, resetToken).expect(400);
    await request(context.app)
      .post('/api/password-reset/confirm')
      .send({ token: resetToken, password: 'nova-senha-456', passwordConfirmation: 'nova-senha-456' })
      .expect(204);

    expect(await verified(context)).toBe(true);
    await login(context.app, { password: 'nova-senha-456' }).expect(200);
  });

  it('limits attempts from the same address', async () => {
    const { app } = await buildUsersApp();
    for (let attempt = 0; attempt < 20; attempt += 1) await verify(app, 'curto').expect(400);

    const response = await verify(app, 'curto');

    expect(response.status).toBe(429);
  });
});

describe('POST /api/users/verify-email/resend', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sends a new link to a pending sign-up and invalidates the earlier one', async () => {
    const context = await pendingSignUp();
    context.clock.advance(31 * SECOND);

    const response = await resend(context.app, ' ANA.SILVA@email.com ');
    const fresh = await takeVerificationToken(context, 'ana.silva@email.com');

    expect(response.status).toBe(204);
    expect(response.body).toEqual({});
    await verify(context.app, context.token).expect(400);
    await verify(context.app, fresh).expect(200);
  });

  it('answers unknown, confirmed and deactivated accounts the same way, without sending anything', async () => {
    const context = await buildUsersApp();
    await registerAndVerify(context.app, { email: 'confirmada@email.com' });
    await registerAndVerify(context.app, { email: 'desativada@email.com' });
    await context.db.execute(sql`update users set deactivated_at = now() where email = 'desativada@email.com'`);
    context.clock.advance(31 * SECOND);

    for (const email of ['ninguem@email.com', 'confirmada@email.com', 'desativada@email.com']) {
      await resend(context.app, email).expect(204);
      expect(await resendDirectly(context, email)).toBe(0);
    }
  });

  it('follows the per-account limits of the confirmation e-mails', async () => {
    const context = await pendingSignUp();

    expect(await resendDirectly(context)).toBe(0);
    context.clock.advance(31 * SECOND);
    expect(await resendDirectly(context)).toBe(1);
  });

  it('logs a failure instead of revealing it', async () => {
    const context = await buildUsersApp();
    vi.spyOn(context.modules.signUp.service, 'resend').mockRejectedValue(new Error('database down'));
    const logged = vi.spyOn(logger, 'error').mockImplementation(() => undefined);

    await resend(context.app).expect(204);

    await vi.waitFor(() =>
      expect(logged).toHaveBeenCalledWith(
        { err: expect.objectContaining({ message: 'database down' }) as unknown },
        'E-mail verification resend failed',
      ),
    );
  });

  it('limits requests from the same address', async () => {
    const { app } = await buildUsersApp();
    for (let attempt = 0; attempt < 10; attempt += 1) await resend(app, 'ninguem@email.com').expect(204);

    const response = await resend(app, 'ninguem@email.com');

    expect(response.status).toBe(429);
  });
});

describe('login before confirming the e-mail', () => {
  it('tells only whoever knows the password to confirm the e-mail first', async () => {
    const context = await pendingSignUp();

    const right = await login(context.app);
    const wrong = await login(context.app, { password: 'senha-errada-123' });

    expect(right.status).toBe(403);
    expect(right.body).toEqual({
      code: 'EMAIL_NOT_VERIFIED',
      message: 'Confirme seu e-mail pelo link que enviamos antes de entrar. Se não recebeu, peça um novo.',
    });
    expect(wrong.status).toBe(401);
    expect(wrong.body).toMatchObject({ code: 'INVALID_CREDENTIALS' });
  });

  it('never accepts a session of an account whose e-mail is not confirmed', async () => {
    const context = await buildUsersApp();
    await registerAndVerify(context.app);
    const { token } = (await login(context.app).expect(200)).body as { token: string };
    await context.db.execute(sql`update users set email_verified_at = null`);

    await request(context.app).get('/api/me').set(as(token)).expect(401);
  });
});

describe('accounts created by the system', () => {
  it('creates the bootstrap admin confirmed, replacing a pending sign-up nobody confirmed', async () => {
    const context = await pendingSignUp();
    const admin = { email: 'ana.silva@email.com', password: 'admin-segura-123' };

    await context.modules.users.bootstrap(admin);

    expect(await verified(context)).toBe(true);
    await verify(context.app, context.token).expect(400);
    await login(context.app).expect(401);
    const response = await login(context.app, admin).expect(200);
    expect(response.body).toMatchObject({ user: { roles: ['admin', 'patient'] } });
  });
});
