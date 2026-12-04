import { sql } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { formatCpf, isValidCpf, maskCpf } from '@/lib/cpf.js';
import { EXAMPLE_MULTI, EXAMPLE_MULTI_IDENTITY, EXAMPLE_PATIENT, SAMPLE_PATIENTS } from '@/modules/seed/seed.data.js';
import { doctorNamed, setupClinic, type Clinic, type Doctor } from './support/doctors.js';
import { offerOf } from './support/exams.js';
import {
  as,
  buildUsersApp,
  cpfFor,
  createAdmin,
  login,
  registerAndLogin,
  registration,
  requestSignUp,
  takeVerificationToken,
  userIdOf,
  verifyEmail,
} from './support/users.js';

type UsersApp = Awaited<ReturnType<typeof buildUsersApp>>;

const ANA = 'ana.silva@email.com';
const OTHER_CPF = '52998224725';
const FIRST_SLOT = '2026-11-25T11:00:00.000Z';

const register = (app: UsersApp['app'], overrides: Record<string, unknown> = {}) =>
  request(app).post('/api/users/register').send(registration(overrides));

const patch = (app: UsersApp['app'], token: string, body: Record<string, unknown>) =>
  request(app).patch('/api/me').set(as(token)).send(body);

async function legacyPatient(context: Pick<UsersApp, 'app' | 'db'>, email: string) {
  const token = await registerAndLogin(context.app, {}, { email });
  await context.db.execute(sql`update users set cpf = null, sex = null, birth_date = null where email = ${email}`);
  return token;
}

describe('sign-up identity', () => {
  it('keeps the CPF digits, the sex and the birth date in the request and gives them to the account', async () => {
    const context = await buildUsersApp();

    const key = await requestSignUp(context.app, { cpf: '529.982.247-25', sex: 'intersex', birthDate: '1990-02-03' });
    const token = await takeVerificationToken(context, ANA);
    const pending = await context.db.execute<Record<string, unknown>>(
      sql`select cpf, sex, birth_date from pending_sign_ups`,
    );
    const verified = await verifyEmail(context.app, token, key).expect(200);
    const me = await request(context.app).get('/api/me').set(as((verified.body as { token: string }).token));

    expect(pending.rows).toEqual([{ cpf: OTHER_CPF, sex: 'intersex', birth_date: '1990-02-03' }]);
    expect(me.body).toMatchObject({ cpf: OTHER_CPF, sex: 'intersex', birthDate: '1990-02-03', identityComplete: true });
  });

  it('requires a valid CPF, a known sex and a birth date, explained in the language of the request', async () => {
    const context = await buildUsersApp();

    const missing = await register(context.app, { cpf: undefined, sex: undefined, birthDate: undefined });
    const wrong = await register(context.app, { cpf: '529.982.247-24', sex: 'other', birthDate: '1899-12-31' }).set(
      'Accept-Language',
      'en',
    );
    const repeated = await register(context.app, { cpf: '111.111.111-11' });

    expect(missing.status).toBe(400);
    expect(Object.keys((missing.body as { fields: object }).fields).sort()).toEqual(['birthDate', 'cpf', 'sex']);
    expect(wrong.body).toMatchObject({
      fields: {
        cpf: 'Enter a valid CPF.',
        sex: 'Choose the sex: female, male or intersex.',
        birthDate: 'Enter a valid date of birth.',
      },
    });
    expect(repeated.body).toMatchObject({ fields: { cpf: 'Informe um CPF válido.' } });
    expect((await context.db.execute(sql`select 1 from pending_sign_ups`)).rows).toHaveLength(0);
  });

  it('refuses a birth date in the future or older than 120 years before answering', async () => {
    const context = await buildUsersApp();

    const future = await register(context.app, { birthDate: '2026-11-21' });
    const old = await register(context.app, { birthDate: '1906-11-19' });
    const oldest = await register(context.app, { birthDate: '1906-11-20', email: 'centenaria@email.com' });

    expect(future.status).toBe(400);
    expect(future.body).toMatchObject({ fields: { birthDate: 'A data de nascimento não pode ser no futuro.' } });
    expect(old.status).toBe(400);
    expect(oldest.status).toBe(202);
  });

  it('confirms whatever the CPF, holding a taken one unverified and telling the admins', async () => {
    const context = await buildUsersApp();
    await createAdmin(context, 'admin@email.com');
    await registerAndLogin(context.app);
    const holderId = await userIdOf(context.db, ANA);

    const takenKey = await requestSignUp(context.app, { email: 'outra@email.com', cpf: formatCpf(cpfFor(ANA)) });
    const freeKey = await requestSignUp(context.app, { email: 'terceira@email.com' });
    const taken = await verifyEmail(context.app, await takeVerificationToken(context, 'outra@email.com'), takenKey);
    const free = await verifyEmail(context.app, await takeVerificationToken(context, 'terceira@email.com'), freeKey);

    expect(taken.status).toBe(200);
    expect(free.status).toBe(200);
    expect(Object.keys(taken.body as object)).toEqual(Object.keys(free.body as object));
    const me = await request(context.app)
      .get('/api/me')
      .set(as((taken.body as { token: string }).token));
    expect(me.body).toMatchObject({ cpf: cpfFor(ANA), identityComplete: true });
    const takenId = await userIdOf(context.db, 'outra@email.com');
    const stored = await context.db.execute(sql`select cpf, held_cpf from users where id = ${takenId}`);
    expect(stored.rows).toEqual([{ cpf: null, held_cpf: cpfFor(ANA) }]);
    const audit = await context.db.execute(
      sql`select actor_type, entity_id, metadata from audit_logs where action = 'user.cpf_held'`,
    );
    expect(audit.rows).toEqual([{ actor_type: 'system', entity_id: takenId, metadata: { cpfHolderId: holderId } }]);
    const notices = await context.db.execute<{ params: Record<string, unknown> }>(
      sql`select params from notifications where type = 'user_registered' order by created_at, id`,
    );
    expect(notices.rows.map(({ params }) => params)).toContainEqual({ userId: takenId, cpfHeld: true });
  });

  it('treats a held CPF like a saved one in the profile, without revealing whose it is', async () => {
    const context = await buildUsersApp();
    await registerAndLogin(context.app);
    const key = await requestSignUp(context.app, { email: 'outra@email.com', cpf: formatCpf(cpfFor(ANA)) });
    const verified = await verifyEmail(context.app, await takeVerificationToken(context, 'outra@email.com'), key);
    const token = (verified.body as { token: string }).token;

    const same = await patch(context.app, token, { cpf: formatCpf(cpfFor(ANA)) });
    const other = await patch(context.app, token, { cpf: OTHER_CPF });

    expect(same.status).toBe(200);
    expect(same.body).toMatchObject({ cpf: cpfFor(ANA), identityComplete: true });
    expect(other.status).toBe(409);
    expect(other.body).toMatchObject({ code: 'CPF_LOCKED' });
  });

  it('creates both accounts when two requests with the same CPF are confirmed at once, binding the CPF to one', async () => {
    const context = await buildUsersApp();
    const cpf = OTHER_CPF;
    const keys = [
      await requestSignUp(context.app, { email: 'primeira@email.com', cpf }),
      await requestSignUp(context.app, { email: 'segunda@email.com', cpf }),
    ];
    const tokens = [
      await takeVerificationToken(context, 'primeira@email.com'),
      await takeVerificationToken(context, 'segunda@email.com'),
    ];

    const answers = await Promise.all(tokens.map((token, index) => verifyEmail(context.app, token, keys[index])));

    expect(answers.map(({ status }) => status)).toEqual([200, 200]);
    const owners = await context.db.execute(sql`select 1 from users where cpf = ${cpf}`);
    const held = await context.db.execute(sql`select 1 from users where held_cpf = ${cpf}`);
    expect(owners.rows).toHaveLength(1);
    expect(held.rows).toHaveLength(1);
  });
});

describe('profile identity', () => {
  it('shows the full CPF only to its owner and reports whether the identity is complete', async () => {
    const context = await buildUsersApp();
    const token = await legacyPatient(context, ANA);

    const before = await request(context.app).get('/api/me').set(as(token));
    const saved = await patch(context.app, token, { cpf: '529.982.247-25', sex: 'female', birthDate: '1986-03-12' });

    expect(before.body).toMatchObject({ cpf: null, sex: null, birthDate: null, identityComplete: false });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ cpf: OTHER_CPF, sex: 'female', birthDate: '1986-03-12', identityComplete: true });
  });

  it('accepts the same CPF again but never another one once saved, and changes nothing else then', async () => {
    const context = await buildUsersApp();
    const token = await registerAndLogin(context.app);
    const own = formatCpf(cpfFor(ANA));

    const same = await patch(context.app, token, { cpf: own, fullName: 'Ana Souza' });
    const other = await patch(context.app, token, { cpf: OTHER_CPF, fullName: 'Ana Trocada' }).set(
      'Accept-Language',
      'en',
    );
    const me = await request(context.app).get('/api/me').set(as(token));

    expect(same.status).toBe(200);
    expect(other.status).toBe(409);
    expect(other.body).toMatchObject({
      code: 'CPF_LOCKED',
      fields: { cpf: 'The CPF cannot be changed once saved. To correct it, contact the clinic team.' },
    });
    expect(me.body).toMatchObject({ cpf: cpfFor(ANA), fullName: 'Ana Souza' });
  });

  it('refuses a CPF of another account without saying whose it is', async () => {
    const context = await buildUsersApp();
    await registerAndLogin(context.app);
    const token = await legacyPatient(context, 'sem.cpf@email.com');

    const response = await patch(context.app, token, { cpf: formatCpf(cpfFor(ANA)), sex: 'male' });
    const me = await request(context.app).get('/api/me').set(as(token));

    expect(response.status).toBe(409);
    expect(response.body).toEqual({
      message: 'Este CPF não pode ser usado nesta conta. Se ele é seu, fale com a equipe da clínica.',
      code: 'CPF_UNAVAILABLE',
      fields: { cpf: 'Este CPF não pode ser usado nesta conta. Se ele é seu, fale com a equipe da clínica.' },
    });
    expect(me.body).toMatchObject({ cpf: null, sex: null });
  });

  it('lets two accounts race for the same free CPF and keeps it with only one', async () => {
    const context = await buildUsersApp();
    const first = await legacyPatient(context, 'corrida.um@email.com');
    const second = await legacyPatient(context, 'corrida.dois@email.com');

    const answers = await Promise.all([first, second].map((token) => patch(context.app, token, { cpf: OTHER_CPF })));

    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
  });

  it('corrects the sex but removes neither the sex nor the birth date', async () => {
    const context = await buildUsersApp();
    const token = await registerAndLogin(context.app);

    const corrected = await patch(context.app, token, { sex: 'male' });
    const noSex = await patch(context.app, token, { sex: null });
    const noBirthDate = await patch(context.app, token, { birthDate: null });
    const blank = await patch(context.app, token, { birthDate: '' });

    expect(corrected.body).toMatchObject({ sex: 'male' });
    expect([noSex.status, noBirthDate.status, blank.status]).toEqual([400, 400, 400]);
  });

  it('blocks an account after 10 refused profile changes in an hour', async () => {
    const context = await buildUsersApp();
    await registerAndLogin(context.app);
    const token = await legacyPatient(context, 'curiosa@email.com');

    for (let attempt = 0; attempt < 10; attempt += 1) {
      await patch(context.app, token, { cpf: formatCpf(cpfFor(ANA)) }).expect(409);
    }
    const blocked = await patch(context.app, token, { cpf: OTHER_CPF });

    expect(blocked.status).toBe(429);
    const other = await legacyPatient(context, 'livre@email.com');
    await patch(context.app, other, { cpf: OTHER_CPF }).expect(200);
  });

  it('does not count saved changes against the refusal limit', async () => {
    const context = await buildUsersApp();
    const token = await registerAndLogin(context.app);

    for (let attempt = 0; attempt < 11; attempt += 1) {
      await patch(context.app, token, { fullName: `Ana ${String.fromCharCode(65 + attempt)}` }).expect(200);
    }
  });
});

describe('booking without identity', () => {
  let context: Clinic;
  let carlos: Doctor;

  beforeAll(async () => {
    context = await setupClinic();
    carlos = await doctorNamed(context, 'Dr. Carlos Mendes');
  }, 60_000);

  const appointment = (token: string) =>
    request(context.app).post('/api/appointments').set(as(token)).send({
      doctorId: carlos.id,
      specialtyId: carlos.specialty.id,
      visitType: 'routine',
      startsAt: FIRST_SLOT,
    });

  it('refuses appointments and exams until the profile has CPF, sex and birth date', async () => {
    const token = await legacyPatient(context, 'incompleta@email.com');
    const offer = await offerOf(context, 'Unidade Central', 'hemograma');

    const refused = await appointment(token).set('Accept-Language', 'en');
    const exam = await request(context.app)
      .post('/api/exam-bookings')
      .set(as(token))
      .send({ ...offer, startsAt: FIRST_SLOT });

    expect(refused.status).toBe(422);
    expect(refused.body).toEqual({
      message: 'To book, add your CPF, sex and date of birth to your profile.',
      code: 'PATIENT_IDENTITY_INCOMPLETE',
    });
    expect(exam.status).toBe(422);
    expect(exam.body).toMatchObject({ code: 'PATIENT_IDENTITY_INCOMPLETE' });
    const booked = await context.db.execute(
      sql`select 1 from bookings b join users u on u.id = b.patient_id where u.email = 'incompleta@email.com'`,
    );
    expect(booked.rows).toHaveLength(0);
  });

  it('books as soon as the missing data is completed', async () => {
    const token = await legacyPatient(context, 'completa@email.com');
    await patch(context.app, token, { birthDate: '1990-01-01', sex: 'female' }).expect(200);

    const stillMissing = await appointment(token);
    await patch(context.app, token, { cpf: OTHER_CPF }).expect(200);
    const booked = await appointment(token);

    expect(stillMissing.status).toBe(422);
    expect(booked.status).toBe(201);
  });
});

describe('who sees the CPF', () => {
  it('shows admins only the masked CPF in the list and in the detail', async () => {
    const context = await buildUsersApp();
    const admin = await createAdmin(context, 'admin@clinica.test');
    await registerAndLogin(context.app);
    const id = (
      await context.db.execute<{ id: string }>(sql`select id from users where email = ${ANA}`)
    ).rows[0]?.id;

    const list = await request(context.app).get('/api/admin/users').query({ search: 'Ana' }).set(as(admin));
    const detail = await request(context.app).get(`/api/admin/users/${id}`).set(as(admin));

    const masked = maskCpf(cpfFor(ANA));
    expect(list.body).toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ cpf: masked })]) as unknown });
    expect(detail.body).toMatchObject({ cpf: masked });
    expect(JSON.stringify([list.body, detail.body])).not.toContain(cpfFor(ANA));
  });

  it('puts the full CPF and the sex in the data export of the owner', async () => {
    const context = await buildUsersApp();
    const token = await registerAndLogin(context.app);

    const response = await request(context.app).get('/api/me/data-export').set(as(token));

    expect(response.status).toBe(200);
    const document = JSON.parse(response.text) as { account: { profile: Record<string, unknown> } };
    expect(document.account.profile).toMatchObject({ cpf: cpfFor(ANA), sex: 'female', birthDate: '1986-03-12' });
  });

  it('clears the CPF and the sex when the account is deleted, freeing the CPF', async () => {
    const context = await buildUsersApp();
    const token = await registerAndLogin(context.app);

    await request(context.app)
      .post('/api/me/deletion')
      .set(as(token))
      .send({ currentPassword: registration().password, confirmation: 'EXCLUIR' })
      .expect(204);
    const rows = await context.db.execute<Record<string, unknown>>(
      sql`select cpf, sex, birth_date from users where anonymized_at is not null`,
    );
    const key = await requestSignUp(context.app, { email: 'nova@email.com', cpf: formatCpf(cpfFor(ANA)) });
    await verifyEmail(context.app, await takeVerificationToken(context, 'nova@email.com'), key).expect(200);

    expect(rows.rows).toEqual([{ cpf: null, sex: null, birth_date: null }]);
    const created = await context.db.execute(sql`select cpf, held_cpf from users where email = 'nova@email.com'`);
    expect(created.rows).toEqual([{ cpf: cpfFor(ANA), held_cpf: null }]);
  });
});

describe('seed identities', () => {
  it('completes the identity of demo patients seeded before it existed', async () => {
    const context = await buildUsersApp();
    const { fullName, email, password, roles } = EXAMPLE_PATIENT;
    await context.modules.users.service.ensureAccount({ fullName, email, password, roles });

    await context.modules.seed.service.seed();
    const rows = await context.db.execute<Record<string, unknown>>(
      sql`select cpf, sex, birth_date from users where email = ${EXAMPLE_PATIENT.email}`,
    );

    expect(rows.rows).toEqual([
      { cpf: EXAMPLE_PATIENT.identity?.cpf, sex: 'female', birth_date: EXAMPLE_PATIENT.identity?.birthDate },
    ]);
  }, 60_000);

  it('gives the shared example account a fixed fake identity that a visitor cannot replace', async () => {
    const context = await buildUsersApp();
    await context.modules.seed.service.seedMultiProfile();
    const token = (
      (await login(context.app, { email: EXAMPLE_MULTI.email, password: EXAMPLE_MULTI.password }).expect(200)).body as {
        token: string;
      }
    ).token;

    const me = await request(context.app).get('/api/me').set(as(token));
    const replaced = await patch(context.app, token, { cpf: OTHER_CPF });

    expect(me.body).toMatchObject({ cpf: EXAMPLE_MULTI_IDENTITY.cpf, identityComplete: true });
    expect(replaced.status).toBe(403);
    expect(replaced.body).toMatchObject({ code: 'EXAMPLE_ACCOUNT_RESTRICTED' });
  }, 60_000);

  it('leaves the CPF correction to the admin route', async () => {
    const context = await buildUsersApp();
    const admin = await createAdmin(context, 'admin@clinica.test');
    await registerAndLogin(context.app);
    const id = (await context.db.execute<{ id: string }>(sql`select id from users where email = ${ANA}`)).rows[0]?.id;

    const response = await request(context.app)
      .patch(`/api/admin/users/${id}`)
      .set(as(admin))
      .send({ cpf: OTHER_CPF });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ cpf: maskCpf(OTHER_CPF) });
  });

  it('uses valid, distinct fake CPFs that let the demo patients book', async () => {
    const identities = [EXAMPLE_PATIENT, ...SAMPLE_PATIENTS].map(({ identity }) => identity);
    const cpfs = [...identities.map((identity) => identity?.cpf ?? ''), EXAMPLE_MULTI_IDENTITY.cpf];

    expect(cpfs.every(isValidCpf)).toBe(true);
    expect(new Set(cpfs).size).toBe(cpfs.length);

    const context = await setupClinic();
    const me = await request(context.app).get('/api/me').set(as(context.examplePatient));
    expect(me.body).toMatchObject({ identityComplete: true, cpf: EXAMPLE_PATIENT.identity?.cpf });
    const example = await login(context.app, { email: EXAMPLE_PATIENT.email, password: EXAMPLE_PATIENT.password });
    expect(example.status).toBe(200);
  }, 60_000);
});
