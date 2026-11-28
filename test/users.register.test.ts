import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { logger } from '@/config/logger.js';
import { registerSchema } from '@/modules/users/user.model.js';
import { TERMS_VERSION } from '@/modules/users/user.service.js';
import { buildUsersApp, login, registerAndVerify, registration, takeVerificationToken } from './support/users.js';

type Context = Awaited<ReturnType<typeof buildUsersApp>>;
const SECOND = 1000;

const register = (app: Context['app'], overrides: Record<string, unknown> = {}) =>
  request(app).post('/api/users/register').send(registration(overrides));

const verify = (app: Context['app'], token: string) => request(app).post('/api/users/verify-email').send({ token });

async function registerDirectly(context: Context, overrides: Record<string, unknown> = {}) {
  await context.modules.signUp.service.register(registerSchema.parse(registration(overrides)));
  await context.mail.drain();
  return context.mailer.sent.length;
}

async function account(context: Context, email = 'ana.silva@email.com') {
  const { rows } = await context.db.execute<{
    id: string;
    full_name: string;
    phone: string | null;
    password_hash: string;
    verified: boolean;
    roles: string[];
    terms: string[];
  }>(sql`
    select id, full_name, phone, password_hash, email_verified_at is not null as verified,
      array(select role from user_roles where user_id = users.id) as roles,
      array(select terms_version from terms_acceptances where user_id = users.id) as terms
    from users where email = ${email}
  `);
  return rows[0];
}

const answer = ({ status, body, headers }: request.Response) => ({
  status,
  body: body as unknown,
  type: headers['content-type'] as unknown,
  length: headers['content-length'] as unknown,
});

describe('POST /api/users/register', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('creates an unconfirmed patient account and e-mails a confirmation link', async () => {
    const context = await buildUsersApp();

    const response = await register(context.app, { email: '  Ana.Silva@Email.com ' });
    const token = await takeVerificationToken(context, 'ana.silva@email.com');

    expect(response.status).toBe(202);
    expect(response.body).toEqual({});
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await account(context)).toMatchObject({
      full_name: 'Ana Maria Silva',
      phone: '+5511987654321',
      verified: false,
      roles: ['patient'],
      terms: [TERMS_VERSION],
    });
  });

  it('writes the confirmation e-mail with the front-end link valid for 24 hours', async () => {
    const context = await buildUsersApp();

    await registerDirectly(context);

    expect(context.mailer.sent[0]).toMatchObject({ to: 'ana.silva@email.com', subject: 'Confirme seu e-mail no Saúde+' });
    expect(context.mailer.sent[0]?.text).toContain('https://app.saudemais.test/confirmar-email#token=');
    expect(context.mailer.sent[0]?.text).toContain('24 horas');
  });

  it('stores only a scrypt hash of the password', async () => {
    const context = await buildUsersApp();

    await registerDirectly(context);

    const stored = await account(context);
    expect(stored?.password_hash).toMatch(/^scrypt\$32768\$8\$1\$/);
    expect(stored?.password_hash).not.toContain('senha-segura-123');
  });

  it('answers a new, a confirmed and a pending e-mail exactly the same way', async () => {
    const context = await buildUsersApp();
    await registerAndVerify(context.app, { email: 'confirmada@email.com' });
    await register(context.app, { email: 'pendente@email.com' }).expect(202);
    context.clock.advance(31 * SECOND);

    const answers = [
      await register(context.app, { email: 'nova@email.com' }),
      await register(context.app, { email: 'confirmada@email.com' }),
      await register(context.app, { email: 'pendente@email.com' }),
    ].map(answer);

    expect(answers[1]).toEqual(answers[0]);
    expect(answers[2]).toEqual(answers[0]);
    expect(answers[0]).toMatchObject({ status: 202, body: {} });
  });

  it('leaves a confirmed account untouched and tells its owner, with a link to create a new password', async () => {
    const context = await buildUsersApp();
    await registerAndVerify(context.app);
    const before = await account(context);
    context.clock.advance(31 * SECOND);

    const sent = await registerDirectly(context, {
      fullName: 'Outra Pessoa',
      phone: '(21) 91234-5678',
      password: 'senha-do-intruso',
      passwordConfirmation: 'senha-do-intruso',
    });

    expect(sent).toBe(1);
    expect(await account(context)).toEqual(before);
    expect(context.mailer.sent[0]).toMatchObject({ to: 'ana.silva@email.com', subject: 'Você já tem conta no Saúde+' });
    expect(context.mailer.sent[0]?.text).toContain('https://app.saudemais.test/login');
    const resetToken = /redefinir-senha#token=([A-Za-z0-9_-]{43})/.exec(context.mailer.sent[0]?.text ?? '')?.[1];
    await request(context.app)
      .post('/api/password-reset/confirm')
      .send({ token: resetToken, password: 'nova-senha-456', passwordConfirmation: 'nova-senha-456' })
      .expect(204);
    await login(context.app, { password: 'senha-do-intruso' }).expect(401);
    await login(context.app, { password: 'nova-senha-456' }).expect(200);
  });

  it('tells the owner of a deactivated account to talk to the clinic, without changing it', async () => {
    const context = await buildUsersApp();
    await registerAndVerify(context.app);
    await context.db.execute(sql`update users set deactivated_at = now()`);
    const before = await account(context);
    context.clock.advance(31 * SECOND);

    expect(await registerDirectly(context, { fullName: 'Outra Pessoa' })).toBe(1);

    expect(await account(context)).toEqual(before);
    expect(context.mailer.sent[0]).toMatchObject({ subject: 'Você já tem conta no Saúde+' });
    expect(context.mailer.sent[0]?.text).toContain('fale com a equipe da clínica');
    expect(context.mailer.sent[0]?.text).not.toContain('#token=');
  });

  it('replaces the data of a pending sign-up and invalidates its earlier link', async () => {
    const context = await buildUsersApp();
    await register(context.app).expect(202);
    const first = await takeVerificationToken(context, 'ana.silva@email.com');
    const pending = await account(context);
    context.clock.advance(31 * SECOND);

    await register(context.app, {
      fullName: 'Ana Souza',
      phone: '',
      password: 'outra-senha-789',
      passwordConfirmation: 'outra-senha-789',
    }).expect(202);
    const second = await takeVerificationToken(context, 'ana.silva@email.com');

    expect(await account(context)).toMatchObject({ id: pending?.id, full_name: 'Ana Souza', phone: null });
    await verify(context.app, first).expect(400);
    await verify(context.app, second).expect(200);
    await login(context.app).expect(401);
    await login(context.app, { password: 'outra-senha-789' }).expect(200);
  });

  it('changes nothing in a pending sign-up while its account cannot receive another e-mail', async () => {
    const context = await buildUsersApp();
    await register(context.app).expect(202);
    const first = await takeVerificationToken(context, 'ana.silva@email.com');
    context.clock.advance(10 * SECOND);

    const sent = await registerDirectly(context, {
      password: 'senha-do-intruso',
      passwordConfirmation: 'senha-do-intruso',
    });

    expect(sent).toBe(0);
    await verify(context.app, first).expect(200);
    await login(context.app).expect(200);
    await login(context.app, { password: 'senha-do-intruso' }).expect(401);
  });

  it('sends at most one e-mail every 30 seconds and 5 per hour to the same account', async () => {
    const context = await buildUsersApp();
    await registerAndVerify(context.app);
    const sent: number[] = [];
    const ask = async (advanceSeconds: number) => {
      context.clock.advance(advanceSeconds * SECOND);
      sent.push(await registerDirectly(context));
    };

    await ask(31);
    await ask(10);
    for (let attempt = 0; attempt < 4; attempt += 1) await ask(31);

    expect(sent).toEqual([1, 1, 2, 3, 4, 4]);
  });

  it('keeps one account and one link when the same e-mail signs up twice at once', async () => {
    const context = await buildUsersApp();

    await Promise.all([registerDirectly(context), registerDirectly(context, { email: 'ANA.SILVA@email.com' })]);

    const { rows } = await context.db.execute<{ users: number; open: number }>(sql`
      select (select count(*)::int from users) as users,
        (select count(*)::int from password_reset_tokens where used_at is null and revoked_at is null) as open
    `);
    expect(rows[0]).toEqual({ users: 1, open: 1 });
    expect(context.mailer.sent).toHaveLength(1);
  });

  it('answers before creating the account and logs a failure instead of revealing it', async () => {
    const context = await buildUsersApp();
    vi.spyOn(context.modules.signUp.service, 'register').mockRejectedValue(new Error('database down'));
    const logged = vi.spyOn(logger, 'error').mockImplementation(() => undefined);

    await register(context.app).expect(202);

    await vi.waitFor(() =>
      expect(logged).toHaveBeenCalledWith(
        { err: expect.objectContaining({ message: 'database down' }) as unknown },
        'Sign-up failed',
      ),
    );
  });

  it('does not notify the administrators before the e-mail is confirmed', async () => {
    const context = await buildUsersApp();

    await registerDirectly(context);

    const { rows } = await context.db.execute<{ total: number }>(
      sql`select count(*)::int as total from notifications where type = 'user_registered'`,
    );
    expect(rows[0]?.total).toBe(0);
  });

  it.each([
    ['a short name', { fullName: 'A' }, 'fullName'],
    ['a single emoji as the name', { fullName: '😀' }, 'fullName'],
    ['a control character in the name', { fullName: 'Ana\u0000Silva' }, 'fullName'],
    ['a line break in the name', { fullName: 'Ana\nSilva' }, 'fullName'],
    ['an invalid e-mail', { email: 'ana' }, 'email'],
    ['an invalid phone', { phone: '123' }, 'phone'],
    ['a short password', { password: 'curta', passwordConfirmation: 'curta' }, 'password'],
    ['a different confirmation', { passwordConfirmation: 'outra-senha-123' }, 'passwordConfirmation'],
    ['terms not accepted', { acceptTerms: false }, 'acceptTerms'],
  ])('rejects %s with a field error', async (_case, overrides, field) => {
    const { app } = await buildUsersApp();

    const response = await register(app, overrides);

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_ERROR' });
    expect((response.body as { fields: Record<string, string> }).fields).toHaveProperty(field);
  });

  it('rejects unknown fields, so nobody can grant themselves a role', async () => {
    const { app } = await buildUsersApp();

    const response = await register(app, { roles: ['admin'] });

    expect(response.status).toBe(400);
  });

  it('limits sign-ups from the same address', async () => {
    const { app } = await buildUsersApp();
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await request(app).post('/api/users/register').send({}).expect(400);
    }

    const response = await register(app);

    expect(response.status).toBe(429);
    expect(response.body).toMatchObject({ code: 'TOO_MANY_REQUESTS' });
  });
});
