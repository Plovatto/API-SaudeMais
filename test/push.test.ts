import { eq } from 'drizzle-orm';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { notificationTypes, pushSubscriptions, sessions, users } from '@/database/schema/index.js';
import type { Role } from '@/database/schema/users.js';
import { HOUR, MINUTE } from '@/lib/time.js';
import type { Delivery } from '@/modules/notifications/notifications.service.js';
import type { PushClient, PushConfig } from '@/modules/push/index.js';
import {
  as,
  buildUsersApp,
  createAdmin,
  createPatient,
  identityFor,
  login,
  registration,
  signUp,
} from './support/users.js';

const BASE = '/api/notifications/push';
const CONFIG: PushConfig = {
  publicKey: 'BPublicKeyForTests',
  privateKey: 'private-key-for-tests',
  subject: 'mailto:ops@saudemais.test',
};
const PATIENT_EMAIL = registration().email;
const EXPIRED = { type: 'appointment_expired', params: {} } as const;

let client: Mock<PushClient>;
let context: Awaited<ReturnType<typeof buildUsersApp>>;

async function build(push: PushConfig | null = CONFIG) {
  client = vi.fn<PushClient>(() => Promise.resolve({}));
  context = await buildUsersApp({ push: push ?? undefined, pushClient: client });
}

const subscription = (n = 1) => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/${n}`,
  keys: { p256dh: `p256dh-${n}`, auth: `auth-${n}` },
});

const getConfig = (token?: string) => {
  const call = request(context.app).get(`${BASE}/config`);
  return token ? call.set(as(token)) : call;
};
const subscribe = (token: string, body: unknown) =>
  request(context.app).put(`${BASE}/subscription`).set(as(token)).send(body as object);
const unsubscribe = (token: string, body: unknown) =>
  request(context.app).delete(`${BASE}/subscription`).set(as(token)).send(body as object);
const stored = () => context.db.select().from(pushSubscriptions);

async function userId(email: string): Promise<string> {
  const [row] = await context.db.select({ id: users.id }).from(users).where(eq(users.email, email));
  if (!row) throw new Error(`${email} does not exist`);
  return row.id;
}

async function multiRoleToken(email: string, roles: Role[]) {
  await context.auth.ensureAccount({
    fullName: 'Pessoa Multipla',
    email,
    password: registration().password,
    roles,
    identity: identityFor(email),
  });
  return ((await login(context.app, { email }).expect(200)).body as { token: string }).token;
}

const deliver = async (email: string, audienceRole: Role, notice: Pick<Delivery, 'type' | 'params' | 'bookingId'> = EXPIRED) => {
  context.modules.push.notifier.deliver([{ userId: await userId(email), audienceRole, ...notice }]);
  await context.modules.push.notifier.settled();
};

const payloadOf = (call: number) => JSON.parse(String(client.mock.calls[call]?.[1])) as Record<string, unknown>;

describe('GET /api/notifications/push/config', () => {
  beforeEach(() => build(), 60_000);

  it('requires a session', async () => {
    expect((await getConfig()).status).toBe(401);
  });

  it('returns the VAPID public key to a signed-in account without caching', async () => {
    const token = await signUp(context.app, PATIENT_EMAIL);

    const response = await getConfig(token).expect(200);

    expect(response.body).toEqual({ publicKey: CONFIG.publicKey });
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('returns a null key when web push is not configured', async () => {
    await build(null);
    const token = await signUp(context.app, PATIENT_EMAIL);

    expect((await getConfig(token).expect(200)).body).toEqual({ publicKey: null });
  });
});

describe('PUT /api/notifications/push/subscription', () => {
  beforeEach(() => build(), 60_000);

  it('requires a session', async () => {
    const response = await request(context.app).put(`${BASE}/subscription`).send(subscription());

    expect(response.status).toBe(401);
  });

  it('stores the subscription for the account and its session without caching', async () => {
    const token = await signUp(context.app, PATIENT_EMAIL);

    const response = await subscribe(token, subscription(1));

    expect(response.status).toBe(204);
    expect(response.headers['cache-control']).toBe('no-store');
    const [row] = await stored();
    expect(row).toMatchObject({ endpoint: subscription(1).endpoint, userId: await userId(PATIENT_EMAIL) });
    const [session] = await context.db.select({ id: sessions.id }).from(sessions);
    expect(row?.sessionId).toBe(session?.id);
  });

  it('removes the subscription when its session ends and keeps the ones of other sessions', async () => {
    const first = await signUp(context.app, PATIENT_EMAIL);
    const second = ((await login(context.app, { email: PATIENT_EMAIL }).expect(200)).body as { token: string }).token;
    await subscribe(first, subscription(1)).expect(204);
    await subscribe(second, subscription(2)).expect(204);

    await request(context.app).post('/api/users/logout').set(as(first)).expect(204);

    expect((await stored()).map(({ endpoint }) => endpoint)).toEqual([subscription(2).endpoint]);
  });

  it('moves a browser to the latest session', async () => {
    const first = await signUp(context.app, PATIENT_EMAIL);
    const second = ((await login(context.app, { email: PATIENT_EMAIL }).expect(200)).body as { token: string }).token;
    await subscribe(first, subscription()).expect(204);
    await subscribe(second, subscription()).expect(204);

    await request(context.app).post('/api/users/logout').set(as(first)).expect(204);

    expect(await stored()).toHaveLength(1);
  });

  it('updates the same browser instead of duplicating it', async () => {
    const token = await signUp(context.app, PATIENT_EMAIL);
    await subscribe(token, subscription()).expect(204);

    await subscribe(token, { ...subscription(), keys: { p256dh: 'new-p256dh', auth: 'new-auth' } }).expect(204);

    const rows = await stored();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ p256dh: 'new-p256dh', auth: 'new-auth' });
  });

  it('moves a browser to the account that subscribed last', async () => {
    const first = await signUp(context.app, PATIENT_EMAIL);
    const second = await createPatient(context, 'second.push@email.com');
    await subscribe(first, subscription()).expect(204);

    await subscribe(second, subscription()).expect(204);

    expect((await stored()).map(({ userId: owner }) => owner)).toEqual([await userId('second.push@email.com')]);
  });

  it('keeps at most 10 subscriptions per account, dropping the oldest', async () => {
    const token = await signUp(context.app, PATIENT_EMAIL);
    for (let n = 1; n <= 12; n += 1) {
      await subscribe(token, subscription(n)).expect(204);
      context.clock.advance(MINUTE);
    }

    const endpoints = (await stored()).map(({ endpoint }) => endpoint);

    expect(endpoints).toHaveLength(10);
    expect(endpoints).not.toContain(subscription(1).endpoint);
    expect(endpoints).not.toContain(subscription(2).endpoint);
    expect(endpoints).toContain(subscription(12).endpoint);
  });

  it('counts the cap per account', async () => {
    const token = await signUp(context.app, PATIENT_EMAIL);
    const other = await createPatient(context, 'other.push@email.com');
    for (let n = 1; n <= 10; n += 1) await subscribe(other, subscription(100 + n)).expect(204);
    for (let n = 1; n <= 10; n += 1) await subscribe(token, subscription(n)).expect(204);

    expect(await stored()).toHaveLength(20);
  });

  it.each([
    ['an http endpoint', { endpoint: 'http://fcm.googleapis.com/fcm/send/1' }],
    ['an endpoint outside the browser push services', { endpoint: 'https://internal.example.test/hook' }],
    ['a look-alike push service host', { endpoint: 'https://fcm.googleapis.com.example.test/send/1' }],
    ['an endpoint that is not a URL', { endpoint: 'not a url' }],
    ['an endpoint over 2048 characters', { endpoint: `https://fcm.googleapis.com/${'a'.repeat(2048)}` }],
    ['a missing p256dh key', { keys: { auth: 'auth-1' } }],
    ['an empty auth key', { keys: { p256dh: 'p256dh-1', auth: '' } }],
    ['a missing keys object', { keys: undefined }],
    ['a role', { role: 'patient' }],
    ['an unknown field', { extra: true }],
  ])('rejects %s', async (_name, change) => {
    const token = await signUp(context.app, PATIENT_EMAIL);

    const response = await subscribe(token, { ...subscription(), ...change });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(await stored()).toEqual([]);
  });
});

describe('DELETE /api/notifications/push/subscription', () => {
  beforeEach(() => build(), 60_000);

  it('requires a session', async () => {
    const response = await request(context.app).delete(`${BASE}/subscription`).send({ endpoint: 'https://x.test/1' });

    expect(response.status).toBe(401);
  });

  it('deletes only the subscriptions of the caller', async () => {
    const owner = await signUp(context.app, PATIENT_EMAIL);
    const stranger = await createPatient(context, 'stranger.push@email.com');
    await subscribe(owner, subscription(1)).expect(204);
    await subscribe(stranger, subscription(2)).expect(204);

    await unsubscribe(stranger, { endpoint: subscription(1).endpoint }).expect(204);
    expect(await stored()).toHaveLength(2);

    await unsubscribe(owner, { endpoint: subscription(1).endpoint }).expect(204);
    expect((await stored()).map(({ endpoint }) => endpoint)).toEqual([subscription(2).endpoint]);
  });

  it('accepts an unknown endpoint', async () => {
    const token = await multiRoleToken('both.push@email.com', ['patient', 'admin']);
    await subscribe(token, subscription()).expect(204);

    await unsubscribe(token, { endpoint: subscription().endpoint }).expect(204);
    await unsubscribe(token, { endpoint: 'https://push.example.test/unknown' }).expect(204);

    expect(await stored()).toEqual([]);
  });

  it.each([
    ['no endpoint', {}],
    ['an empty endpoint', { endpoint: '' }],
    ['an endpoint over 2048 characters', { endpoint: 'a'.repeat(2049) }],
    ['an unknown field', { endpoint: 'https://x.test/1', extra: true }],
  ])('rejects %s', async (_name, body) => {
    const token = await signUp(context.app, PATIENT_EMAIL);

    const response = await unsubscribe(token, body);

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_ERROR' });
  });
});

describe('push delivery', () => {
  beforeEach(() => build(), 60_000);

  it('pushes at once to every subscription of the recipient, with high urgency and a one-day TTL', async () => {
    const token = await multiRoleToken('both.push@email.com', ['patient', 'admin']);
    await subscribe(token, subscription(1)).expect(204);
    const patient = await signUp(context.app, PATIENT_EMAIL);
    await subscribe(patient, subscription(3)).expect(204);
    await context.modules.push.notifier.settled();
    client.mockClear();

    await deliver('both.push@email.com', 'admin', { ...EXPIRED, bookingId: null });

    expect(client).toHaveBeenCalledTimes(1);
    const [target, , options] = client.mock.calls[0] ?? [];
    expect(target).toEqual({ endpoint: subscription(1).endpoint, keys: subscription(1).keys });
    expect(options).toMatchObject({
      urgency: 'high',
      TTL: 86_400,
      timeout: expect.any(Number) as number,
      vapidDetails: { subject: CONFIG.subject, publicKey: CONFIG.publicKey, privateKey: CONFIG.privateKey },
    });
  });

  it('does not push to a browser whose session ended', async () => {
    const token = await signUp(context.app, PATIENT_EMAIL);
    await subscribe(token, subscription()).expect(204);
    await request(context.app).post('/api/users/logout').set(as(token)).expect(204);

    await deliver(PATIENT_EMAIL, 'patient');

    expect(client).not.toHaveBeenCalled();
  });

  it('does not push to a browser whose session expired before maintenance removed it', async () => {
    const token = await signUp(context.app, PATIENT_EMAIL);
    await subscribe(token, subscription()).expect(204);
    context.clock.advance(73 * HOUR);

    await deliver(PATIENT_EMAIL, 'patient');

    expect(client).not.toHaveBeenCalled();
    expect(await stored()).toHaveLength(1);
  });

  it('sends the versioned payload in Portuguese by default and in the language the account chose', async () => {
    const portuguese = await signUp(context.app, PATIENT_EMAIL);
    await createPatient(context, 'english.push@email.com');
    await context.db.update(users).set({ locale: 'en' }).where(eq(users.email, 'english.push@email.com'));
    const english = ((await login(context.app, { email: 'english.push@email.com' }).expect(200)).body as { token: string })
      .token;
    await subscribe(portuguese, subscription(1)).expect(204);
    await subscribe(english, subscription(2)).expect(204);

    await deliver(PATIENT_EMAIL, 'patient');
    await deliver('english.push@email.com', 'patient');

    expect(payloadOf(0)).toEqual({
      v: 1,
      id: null,
      type: 'appointment_expired',
      title: 'Pedido de consulta não confirmado',
      body: 'O pedido de consulta não foi confirmado a tempo. Escolha outro horário.',
      lang: 'pt',
      role: 'patient',
      bookingId: null,
      createdAt: context.clock.now().toISOString(),
    });
    expect(payloadOf(1)).toMatchObject({
      lang: 'en',
      title: 'Appointment request not confirmed',
      body: 'The appointment request was not confirmed in time. Choose another time.',
    });
  });

  it('writes a title and body for every notification type in both languages', async () => {
    const token = await signUp(context.app, PATIENT_EMAIL);
    await subscribe(token, subscription()).expect(204);

    for (const type of notificationTypes) {
      for (const locale of ['pt', 'en'] as const) {
        await context.db.update(users).set({ locale }).where(eq(users.email, PATIENT_EMAIL));
        client.mockClear();
        await deliver(PATIENT_EMAIL, 'patient', { type, params: { count: 2, kind: 'prescription' } });
        expect(payloadOf(0)).toMatchObject({ type, lang: locale });
        expect(String(payloadOf(0).title).length).toBeGreaterThan(0);
        expect(String(payloadOf(0).body).length).toBeGreaterThan(0);
      }
    }
  });

  it('removes a subscription the push service reports as gone and keeps the others', async () => {
    const token = await signUp(context.app, PATIENT_EMAIL);
    for (const n of [1, 2, 3, 4]) await subscribe(token, subscription(n)).expect(204);
    const failures = new Map([
      [subscription(1).endpoint, 410],
      [subscription(2).endpoint, 404],
      [subscription(3).endpoint, 500],
    ]);
    client.mockImplementation((target) => {
      const statusCode = failures.get(target.endpoint);
      return statusCode ? Promise.reject(Object.assign(new Error('push failed'), { statusCode })) : Promise.resolve({});
    });

    await deliver(PATIENT_EMAIL, 'patient');

    expect(client).toHaveBeenCalledTimes(4);
    expect((await stored()).map(({ endpoint }) => endpoint).sort()).toEqual([
      subscription(3).endpoint,
      subscription(4).endpoint,
    ]);
  });

  it('never throws when the push client fails without a status', async () => {
    const token = await signUp(context.app, PATIENT_EMAIL);
    await subscribe(token, subscription()).expect(204);
    client.mockRejectedValue(new Error('socket hang up'));

    await expect(deliver(PATIENT_EMAIL, 'patient')).resolves.toBeUndefined();
    expect(await stored()).toHaveLength(1);
  });

  it('does not push to deactivated accounts', async () => {
    const token = await signUp(context.app, PATIENT_EMAIL);
    await subscribe(token, subscription()).expect(204);
    await context.db.update(users).set({ deactivatedAt: context.clock.now() }).where(eq(users.email, PATIENT_EMAIL));

    await deliver(PATIENT_EMAIL, 'patient');

    expect(client).not.toHaveBeenCalled();
  });

  it('is a no-op when web push is not configured', async () => {
    await build(null);
    const token = await signUp(context.app, PATIENT_EMAIL);
    await subscribe(token, subscription()).expect(204);

    await deliver(PATIENT_EMAIL, 'patient');

    expect(client).not.toHaveBeenCalled();
  });

  it('pushes together with the in-app notice of the flow that created it', async () => {
    const admin = await createAdmin(context, 'admin.push@email.com');
    await subscribe(admin, subscription()).expect(204);

    await signUp(context.app, 'nova.paciente.push@email.com');

    await vi.waitFor(() => expect(client).toHaveBeenCalledTimes(1));
    expect(payloadOf(0)).toMatchObject({ type: 'user_registered', role: 'admin', bookingId: null, lang: 'pt' });
    expect(JSON.stringify(payloadOf(0))).not.toContain('nova.paciente.push@email.com');
  });
});
