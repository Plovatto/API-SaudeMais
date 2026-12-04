import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { logger } from '@/config/logger.js';
import type { Locale } from '@/lib/locale.js';
import { SIGN_UP_MAIL_LIMITS, SignUpRepository, type SignUpRequest } from '@/modules/sign-up/sign-up.repository.js';
import { registerSchema } from '@/modules/users/user.model.js';
import { TERMS_VERSION } from '@/modules/users/user.service.js';
import { hashToken } from '@/modules/users/user.token.js';
import {
  as,
  buildUsersApp,
  cpfFor,
  HOUR,
  login,
  newRequestKey,
  nextResetToken,
  registerAndVerify,
  registration,
  takeVerificationToken,
  verifyEmail,
} from './support/users.js';

type Context = Awaited<ReturnType<typeof buildUsersApp>>;
const SECOND = 1000;
const HOME = '198.51.100.0/24';
const INTRUDER = { fullName: 'Pessoa Intrusa', password: 'senha-do-intruso', passwordConfirmation: 'senha-do-intruso' };

const register = (app: Context['app'], overrides: Record<string, unknown> = {}) =>
  request(app).post('/api/users/register').send(registration(overrides));

const verify = verifyEmail;

const keyOf = (response: request.Response) => (response.body as { requestKey: string }).requestKey;

async function registerDirectly(
  context: Context,
  overrides: Record<string, unknown> = {},
  network = HOME,
  locale: Locale = 'pt',
  requestKeyHash = newRequestKey().requestKeyHash,
) {
  await context.modules.signUp.service.register(
    registerSchema.parse(registration(overrides)),
    network,
    locale,
    requestKeyHash,
  );
  await context.mail.drain();
  return context.mailer.sent.length;
}

async function counts(context: Context) {
  const { rows } = await context.db.execute<{ users: number; pending: number }>(sql`
    select (select count(*)::int from users) as users, (select count(*)::int from pending_sign_ups) as pending
  `);
  return rows[0];
}

const answer = ({ status, body, headers }: request.Response) => ({
  status,
  body: Object.keys(body as object),
  type: headers['content-type'] as unknown,
  length: headers['content-length'] as unknown,
});

describe('POST /api/users/register', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps the request with its own data, creates no account and e-mails a confirmation link', async () => {
    const context = await buildUsersApp();

    const response = await register(context.app, { email: '  Ana.Silva@Email.com ' });
    const token = await takeVerificationToken(context, 'ana.silva@email.com');

    expect(response.status).toBe(202);
    expect(response.body).toEqual({ requestKey: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) as unknown });
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await counts(context)).toEqual({ users: 0, pending: 1 });
    const { rows } = await context.db.execute<Record<string, unknown>>(sql`
      select email, full_name, phone, terms_version, password_hash, locale, request_key_hash from pending_sign_ups
    `);
    expect(rows[0]).toMatchObject({
      email: 'ana.silva@email.com',
      full_name: 'Ana Maria Silva',
      phone: '+5511987654321',
      terms_version: TERMS_VERSION,
      locale: 'pt',
      password_hash: expect.stringMatching(/^scrypt\$32768\$8\$1\$/) as unknown,
      request_key_hash: hashToken(keyOf(response)),
    });
  });

  it('explains invalid sign-up fields in the language of the request', async () => {
    const context = await buildUsersApp();

    const response = await register(context.app, { password: 'curta', passwordConfirmation: 'outra' }).set(
      'Accept-Language',
      'en',
    );

    expect(response.status).toBe(400);
    expect(response.headers['content-language']).toBe('en');
    expect(response.body).toEqual({
      message: 'Invalid data.',
      code: 'VALIDATION_ERROR',
      fields: {
        password: 'The password must have at least 8 characters.',
        passwordConfirmation: 'The passwords do not match.',
      },
    });
  });

  it('remembers the language of the request and gives it to the account it creates', async () => {
    const context = await buildUsersApp();

    await register(context.app).set('Accept-Language', 'en-US,en;q=0.9').expect(202);
    const token = await takeVerificationToken(context, 'ana.silva@email.com');
    const confirmed = await verify(context.app, token).expect(200);

    expect(confirmed.body).toMatchObject({ user: { email: 'ana.silva@email.com', locale: 'en' } });
  });

  it('writes a confirmation e-mail that warns strangers not to click and repeats nothing typed in the form', async () => {
    const context = await buildUsersApp();

    await registerDirectly(context, { fullName: 'Compre Agora Em Spam' });

    const [message] = context.mailer.sent;
    expect(message).toMatchObject({ to: 'ana.silva@email.com', subject: 'Confirme seu e-mail no Saúde+' });
    expect(message?.text).toContain('https://app.saudemais.test/confirmar-email#token=');
    expect(message?.text).toContain('24 horas');
    expect(message?.text).toContain('Se você não pediu esta conta, não abra o link');
    expect(message?.text).not.toContain('Compre Agora');
    expect(message?.text).not.toContain('98765');
  });

  it('answers a new e-mail, one with an account and one with a pending request exactly the same way', async () => {
    const context = await buildUsersApp();
    await registerAndVerify(context.app, { email: 'conta@email.com' });
    await register(context.app, { email: 'pendente@email.com' }).expect(202);
    context.clock.advance(61 * SECOND);

    const answers = [
      await register(context.app, { email: 'nova@email.com' }),
      await register(context.app, { email: 'conta@email.com' }),
      await register(context.app, { email: 'pendente@email.com' }),
    ].map(answer);

    expect(answers[1]).toEqual(answers[0]);
    expect(answers[2]).toEqual(answers[0]);
    expect(answers[0]).toMatchObject({ status: 202, body: ['requestKey'] });
  });

  it('leaves an existing account untouched and sends its owner a notice without any token', async () => {
    const context = await buildUsersApp();
    await registerAndVerify(context.app);

    expect(await registerDirectly(context, INTRUDER)).toBe(1);

    const [message] = context.mailer.sent;
    expect(message).toMatchObject({ to: 'ana.silva@email.com', subject: 'Você já tem conta no Saúde+' });
    expect(message?.text).toContain('https://app.saudemais.test/login');
    expect(message?.text).toContain('https://app.saudemais.test/esqueci-senha');
    expect(message?.text).not.toContain('#token=');
    expect(message?.text).not.toContain('Pessoa Intrusa');
    expect(await counts(context)).toEqual({ users: 1, pending: 0 });
    await login(context.app).expect(200);
    await login(context.app, { password: INTRUDER.password }).expect(401);
  });

  it('writes the confirmation in the language of the request', async () => {
    const context = await buildUsersApp();

    await register(context.app).set('Accept-Language', 'en').expect(202);

    const message = await vi.waitFor(async () => {
      await context.mail.drain();
      const [sent] = context.mailer.sent;
      if (!sent) throw new Error('No confirmation was sent');
      return sent;
    });
    expect(message).toMatchObject({ to: 'ana.silva@email.com', subject: 'Confirm your e-mail on Saúde+' });
    expect(message.text).toContain('within 24 hours');
    expect(message.text).toContain('Confirm my e-mail: https://app.saudemais.test/confirmar-email#token=');
    expect(message.html).toContain('lang="en"');
  });

  it('writes the notice in the language the owner chose, else in portuguese, never in the language of the request', async () => {
    const chosen = await buildUsersApp();
    await registerAndVerify(chosen.app);
    await chosen.db.execute(sql`update users set locale = 'en'`);
    const unchosen = await buildUsersApp();
    await registerAndVerify(unchosen.app);
    await unchosen.db.execute(sql`update users set locale = null`);

    await registerDirectly(chosen, INTRUDER, HOME, 'pt');
    await registerDirectly(unchosen, INTRUDER, HOME, 'en');

    expect(chosen.mailer.sent[0]?.subject).toBe('You already have a Saúde+ account');
    expect(chosen.mailer.sent[0]?.text).toContain('https://app.saudemais.test/esqueci-senha');
    expect(unchosen.mailer.sent[0]?.subject).toBe('Você já tem conta no Saúde+');

  });

  it('keeps the open password reset link of the owner when the notice is sent', async () => {
    const context = await buildUsersApp();
    await registerAndVerify(context.app);
    const resetToken = await nextResetToken(context, () =>
      context.modules.passwordReset.service.request({ email: 'ana.silva@email.com' }, 'pt'),
    );

    await registerDirectly(context, INTRUDER);

    await request(context.app)
      .post('/api/password-reset/confirm')
      .send({ token: resetToken, password: 'nova-senha-456', passwordConfirmation: 'nova-senha-456' })
      .expect(204);
  });

  it('never lets a later request for the same e-mail change the first one', async () => {
    const context = await buildUsersApp();
    const victimKey = keyOf(await register(context.app).expect(202));
    const victim = await takeVerificationToken(context, 'ana.silva@email.com');
    context.clock.advance(61 * SECOND);
    await register(context.app, INTRUDER).expect(202);
    const intruder = await takeVerificationToken(context, 'ana.silva@email.com');

    const confirmed = await verify(context.app, victim, victimKey).expect(200);

    expect(confirmed.body).toMatchObject({ user: { fullName: 'Ana Maria Silva' } });
    await login(context.app).expect(200);
    await login(context.app, { password: INTRUDER.password }).expect(401);
    await verify(context.app, intruder).expect(400);
  });

  it('never lets an earlier request for the same e-mail decide the password of whoever confirms', async () => {
    const context = await buildUsersApp();
    await register(context.app, INTRUDER).expect(202);
    await takeVerificationToken(context, 'ana.silva@email.com');
    context.clock.advance(61 * SECOND);
    const victimKey = keyOf(await register(context.app).expect(202));
    const victim = await takeVerificationToken(context, 'ana.silva@email.com');

    await verify(context.app, victim, victimKey).expect(200);

    await login(context.app).expect(200);
    await login(context.app, { password: INTRUDER.password }).expect(401);
    expect(await counts(context)).toEqual({ users: 1, pending: 0 });
  });

  it('gives each person who registers the same e-mail a link that creates the account with their own data', async () => {
    const context = await buildUsersApp();
    await register(context.app).expect(202);
    await takeVerificationToken(context, 'ana.silva@email.com');
    context.clock.advance(61 * SECOND);
    const secondKey = keyOf(await register(context.app, { ...INTRUDER, phone: '' }).expect(202));
    const second = await takeVerificationToken(context, 'ana.silva@email.com');

    const confirmed = await verify(context.app, second, secondKey).expect(200);

    expect(confirmed.body).toMatchObject({ user: { fullName: 'Pessoa Intrusa', phone: null } });
    await login(context.app, { password: INTRUDER.password }).expect(200);
    await login(context.app).expect(401);
  });

  it('sends at most 2 confirmations a day to an address from the same network, one per minute', async () => {
    const context = await buildUsersApp();
    const sent: number[] = [];
    for (const advanceSeconds of [0, 10, 61, 61]) {
      context.clock.advance(advanceSeconds * SECOND);
      sent.push(await registerDirectly(context));
    }
    context.clock.advance(61 * SECOND);
    sent.push(await registerDirectly(context, {}, '203.0.113.0/24'));
    context.clock.advance(24 * HOUR);
    sent.push(await registerDirectly(context));

    expect(sent).toEqual([1, 1, 2, 2, 3, 4]);
  });

  it('sends at most 10 confirmations a day to an address however many networks ask', async () => {
    const context = await buildUsersApp();
    for (let network = 0; network < 11; network += 1) {
      context.clock.advance(61 * SECOND);
      await registerDirectly(context, {}, `10.0.${network}.0/24`);
    }

    expect(context.mailer.sent).toHaveLength(10);
  });

  it('caps the notices to the owner of an account per network in the same way', async () => {
    const context = await buildUsersApp();
    await registerAndVerify(context.app);
    const sent: number[] = [];
    for (const advanceSeconds of [0, 10, 61, 61]) {
      context.clock.advance(advanceSeconds * SECOND);
      sent.push(await registerDirectly(context));
    }
    context.clock.advance(61 * SECOND);
    sent.push(await registerDirectly(context, {}, '203.0.113.0/24'));

    expect(sent).toEqual([1, 1, 2, 2, 3]);
  });

  it('sends one e-mail and keeps both requests when the same address signs up twice at once', async () => {
    const context = await buildUsersApp();

    await Promise.all([registerDirectly(context), registerDirectly(context, { email: 'ANA.SILVA@email.com' })]);

    expect(await counts(context)).toEqual({ users: 0, pending: 2 });
    expect(context.mailer.sent).toHaveLength(1);
  });

  it('answers before doing any work and logs a failure instead of revealing it', async () => {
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
    context.clock.advance(HOUR);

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

describe('who controls the account a link creates', () => {
  it('uses nothing typed in the request when the link is opened without its key', async () => {
    const context = await buildUsersApp();
    await register(context.app, INTRUDER).expect(202);
    const link = await takeVerificationToken(context, 'ana.silva@email.com');

    const confirmed = await verify(context.app, link).expect(200);
    const me = await request(context.app)
      .get('/api/me')
      .set(as((confirmed.body as { token: string }).token));

    expect(confirmed.body).toMatchObject({ user: { email: 'ana.silva@email.com', phone: null, roles: ['patient'] } });
    expect(me.body).toMatchObject({ cpf: null, sex: null, birthDate: null, identityComplete: false });
    await login(context.app, { password: INTRUDER.password }).expect(401);
    const terms = await context.db.execute(sql`select 1 from terms_acceptances`);
    expect(terms.rows).toHaveLength(0);
  });

  it('ignores the key of a request for another e-mail', async () => {
    const context = await buildUsersApp();
    const otherKey = keyOf(await register(context.app, { email: 'outra@email.com' }).expect(202));
    await register(context.app, INTRUDER).expect(202);
    const link = await takeVerificationToken(context, 'ana.silva@email.com');

    await verify(context.app, link, otherKey).expect(200);

    await login(context.app, { password: INTRUDER.password }).expect(401);
  });

  it('creates the account from the request of the key even when the opened link came from another request', async () => {
    const context = await buildUsersApp();
    await register(context.app, INTRUDER).expect(202);
    const intruderLink = await takeVerificationToken(context, 'ana.silva@email.com');
    context.clock.advance(61 * SECOND);
    const ownKey = keyOf(await register(context.app).expect(202));
    await takeVerificationToken(context, 'ana.silva@email.com');

    const confirmed = await verify(context.app, intruderLink, ownKey).expect(200);

    expect(confirmed.body).toMatchObject({ user: { fullName: 'Ana Maria Silva', phone: '+5511987654321' } });
    await login(context.app).expect(200);
    await login(context.app, { password: INTRUDER.password }).expect(401);
  });

  it('keeps the request of the owner after strangers used up the e-mails of the address, so a link already sent works', async () => {
    const context = await buildUsersApp();
    for (let network = 0; network < SIGN_UP_MAIL_LIMITS.perAddressPerDay; network += 1) {
      context.clock.advance(61 * SECOND);
      await registerDirectly(context, INTRUDER, `10.0.${network}.0/24`);
    }
    const strangerLink = await takeVerificationToken(context, 'ana.silva@email.com');
    const own = newRequestKey();
    context.clock.advance(61 * SECOND);

    const sent = await registerDirectly(context, {}, HOME, 'pt', own.requestKeyHash);

    expect(sent).toBe(SIGN_UP_MAIL_LIMITS.perAddressPerDay - 1);
    await verify(context.app, strangerLink, own.requestKey).expect(200);
    await login(context.app).expect(200);
    await login(context.app, { password: INTRUDER.password }).expect(401);
  });
});

describe('sign-up limits of whoever asks', () => {
  const limited = (context: Context, limits: Partial<typeof SIGN_UP_MAIL_LIMITS>) =>
    new SignUpRepository(context.db, { ...SIGN_UP_MAIL_LIMITS, ...limits });

  const signUpRequest = (email: string, network: string, now: Date): SignUpRequest => ({
    email,
    fullName: 'Pessoa de Teste',
    phone: undefined,
    cpf: cpfFor(email),
    sex: 'female',
    birthDate: '1990-01-01',
    passwordHash: 'x',
    termsVersion: TERMS_VERSION,
    locale: 'pt',
    tokenHash: newRequestKey().requestKeyHash,
    requestKeyHash: newRequestKey().requestKeyHash,
    network,
    now,
    expiresAt: new Date(now.getTime() + 24 * HOUR),
  });

  it('stops a network once it reaches its daily requests, whatever the addresses, storing nothing more', async () => {
    const context = await buildUsersApp();
    const repository = limited(context, { perNetworkPerDay: 3 });
    const ask = async (email: string, network = HOME) =>
      (await repository.request(signUpRequest(email, network, context.clock.now()))).kind;

    const outcomes = [
      await ask('a@email.com'),
      await ask('b@email.com'),
      await ask('c@email.com'),
      await ask('d@email.com'),
      await ask('e@email.com', '203.0.113.0/24'),
    ];

    expect(outcomes).toEqual(['confirmation', 'confirmation', 'confirmation', 'none', 'confirmation']);
    expect((await counts(context))?.pending).toBe(4);
  });

  it('caps the confirmation e-mails of the whole system per hour and per day', async () => {
    const context = await buildUsersApp();
    const repository = limited(context, { totalPerHour: 2, totalPerDay: 3 });
    let asked = 0;
    const ask = async () => {
      asked += 1;
      const pending = signUpRequest(`pessoa${asked}@email.com`, `10.1.${asked}.0/24`, context.clock.now());
      return (await repository.request(pending)).kind;
    };

    const outcomes = [await ask(), await ask(), await ask()];
    context.clock.advance(HOUR + SECOND);
    outcomes.push(await ask(), await ask());
    context.clock.advance(24 * HOUR);
    outcomes.push(await ask());

    expect(outcomes).toEqual(['confirmation', 'confirmation', 'none', 'confirmation', 'none', 'confirmation']);
  });
});
