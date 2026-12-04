import { sql } from 'drizzle-orm';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createMaintenance } from '@/jobs/maintenance.js';
import type { BookingsService } from '@/modules/bookings/bookings.service.js';
import type { NotificationsService } from '@/modules/notifications/notifications.service.js';
import {
  EXAMPLE_DOCTOR,
  EXAMPLE_MULTI,
  EXAMPLE_MULTI_ID,
  EXAMPLE_MULTI_IDENTITY,
  EXAMPLE_MULTI_PROFILE,
  EXAMPLE_PATIENT,
} from '@/modules/seed/seed.data.js';
import { createTestDb } from './support/create-test-db.js';
import { fixedClock } from './support/fixed-clock.js';
import { as, buildUsersApp, createAdmin, createPatient, login, START } from './support/users.js';

const credentials = { email: EXAMPLE_MULTI.email, password: EXAMPLE_MULTI.password };

async function exampleToken(app: Seeded['app']) {
  return ((await login(app, credentials)).body as { token: string }).token;
}

type Seeded = Awaited<ReturnType<typeof seeded>>;

async function idOf({ db }: Seeded, table: 'units' | 'specialties', name: string) {
  const { rows } = await db.execute<{ id: string }>(sql`select id from ${sql.identifier(table)} where name = ${name}`);
  return rows[0]?.id;
}

function expectRestricted(response: request.Response) {
  expect(response.status).toBe(403);
  expect(response.body).toMatchObject({ code: 'EXAMPLE_ACCOUNT_RESTRICTED' });
}

async function seeded() {
  const context = await buildUsersApp();
  await context.modules.seed.service.seed();
  await context.modules.seed.service.seedMultiProfile();
  return context;
}

describe('example account', () => {
  it('is created once with the three profiles and a doctor profile', async () => {
    const context = await seeded();

    const response = await login(context.app, credentials);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      user: { id: EXAMPLE_MULTI_ID, fullName: EXAMPLE_MULTI.fullName, roles: ['admin', 'doctor', 'patient'] },
    });
    expect(await context.modules.seed.service.restoreExample()).toBe(false);
  });

  it('puts back every personal detail a visitor changed', async () => {
    const context = await seeded();
    const { db } = context;
    await db.execute(sql`
      update users set full_name = 'Visitante', email = 'outra@pessoa.com', phone = '+5511999999999',
        birth_date = '1990-01-01', sex = 'female', locale = 'en', password_hash = 'x', deactivated_at = now() where id = ${EXAMPLE_MULTI_ID}
    `);
    await db.execute(sql`delete from user_roles where user_id = ${EXAMPLE_MULTI_ID} and role = 'admin'`);
    await db.execute(sql`update doctor_profiles set appointment_duration_min = 45 where user_id = ${EXAMPLE_MULTI_ID}`);
    await db.execute(sql`
      insert into email_preferences (user_id, topic, enabled)
      select ${EXAMPLE_MULTI_ID}, 'booking_decision', false
    `);

    expect(await context.modules.seed.service.restoreExample()).toBe(true);

    const row = await db.execute<{
      full_name: string;
      email: string;
      phone: string | null;
      birth_date: string | null;
      cpf: string | null;
      sex: string | null;
      locale: string | null;
      deactivated_at: string | null;
    }>(sql`select full_name, email, phone, birth_date, cpf, sex, locale, deactivated_at from users where id = ${EXAMPLE_MULTI_ID}`);
    expect(row.rows[0]).toEqual({
      full_name: EXAMPLE_MULTI.fullName,
      email: EXAMPLE_MULTI.email,
      phone: null,
      birth_date: EXAMPLE_MULTI_IDENTITY.birthDate,
      cpf: EXAMPLE_MULTI_IDENTITY.cpf,
      sex: EXAMPLE_MULTI_IDENTITY.sex,
      locale: null,
      deactivated_at: null,
    });
    const response = await login(context.app, credentials);
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ user: { roles: ['admin', 'doctor', 'patient'] } });
    const preferences = await db.execute<{ total: number }>(
      sql`select count(*)::int as total from email_preferences where user_id = ${EXAMPLE_MULTI_ID}`,
    );
    expect(preferences.rows[0]?.total).toBe(0);
    const duration = await db.execute<{ appointment_duration_min: number | null }>(
      sql`select appointment_duration_min from doctor_profiles where user_id = ${EXAMPLE_MULTI_ID}`,
    );
    expect(duration.rows[0]?.appointment_duration_min).toBeNull();
    expect(await context.modules.seed.service.restoreExample()).toBe(false);
  });

  it('ends the sessions of whoever was using it when something had changed', async () => {
    const context = await seeded();
    const first = await login(context.app, credentials);
    const token = (first.body as { token: string }).token;
    await context.db.execute(sql`update users set full_name = 'Visitante' where id = ${EXAMPLE_MULTI_ID}`);

    await context.modules.seed.service.restoreExample();

    const me = await request(context.app).get('/api/me').set(as(token));
    expect(me.status).toBe(401);
  });

  it('cannot hand out or take away doctor and admin profiles or create or revoke lab integrations', async () => {
    const context = await seeded();
    const token = await exampleToken(context.app);
    const visitor = await createPatient(context, 'visitante@email.com');
    const [patient] = (await context.db.execute(sql`select id from users where email = 'visitante@email.com'`))
      .rows as { id: string }[];
    const post = (path: string, body?: object) => request(context.app).post(path).set(as(token)).send(body);
    const person = { fullName: 'Carla Mendes', email: 'carla.mendes@email.com', phone: '(11) 98765-4321' };

    const refused = [
      await post(`/api/admin/users/${patient?.id}/roles/admin`),
      await post('/api/admin/users', { ...person, role: 'admin' }),
      await post('/api/admin/integration-clients', { name: 'Laboratório Visitante' }),
    ];

    await createAdmin(context, 'admin.real@email.com');
    const [admin] = (await context.db.execute(sql`select id from users where email = 'admin.real@email.com'`))
      .rows as { id: string }[];
    refused.push(
      await request(context.app).delete(`/api/admin/users/${admin?.id}/roles/admin`).set(as(token)),
      await post(`/api/admin/users/${admin?.id}/deactivate`),
    );

    const [place] = (
      await context.db.execute(sql`
        select s.id as "specialtyId", u.id as "unitId" from specialties s, units u
        where s.is_active and u.is_active limit 1
      `)
    ).rows as { specialtyId: string; unitId: string }[];
    const [doctor] = (
      await context.db.execute(sql`select user_id as id from doctor_profiles where user_id <> ${EXAMPLE_MULTI_ID} limit 1`)
    ).rows as { id: string }[];
    const doctorProfile = {
      specialties: [{ specialtyId: place?.specialtyId }],
      unitId: place?.unitId,
      registryNumber: '654321',
      registryUf: 'SP',
    };
    refused.push(
      await post('/api/admin/users', { ...person, email: 'medico.visitante@email.com', role: 'doctor', doctorProfile }),
      await post(`/api/admin/users/${patient?.id}/doctor-profile`, doctorProfile),
      await request(context.app).delete(`/api/admin/users/${doctor?.id}/doctor-profile`).set(as(token)),
      await post('/api/admin/users', { ...person, role: 'patient' }),
      await post(`/api/admin/users/${doctor?.id}/deactivate`),
    );

    const [labClient] = (await context.db.execute(sql`select id from integration_clients limit 1`)).rows as {
      id: string;
    }[];
    expect(labClient).toBeDefined();
    refused.push(await post(`/api/admin/integration-clients/${labClient?.id}/revoke`));

    const patchProfile = (id: string | undefined, body: object) =>
      request(context.app).patch(`/api/admin/users/${id}/doctor-profile`).set(as(token)).send(body);
    refused.push(
      await patchProfile(EXAMPLE_MULTI_ID, { registryNumber: '777777' }),
      await patchProfile(doctor?.id, { registryNumber: '888888' }),
    );

    await context.db.execute(sql`update users set deactivated_at = now() where id in (${admin?.id}, ${doctor?.id})`);
    refused.push(
      await post(`/api/admin/users/${admin?.id}/reactivate`),
      await post(`/api/admin/users/${doctor?.id}/reactivate`),
    );

    for (const response of refused) {
      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({ code: 'EXAMPLE_ACCOUNT_RESTRICTED' });
    }
    const created = await context.db.execute(sql`select 1 from users where email = ${person.email}`);
    expect(created.rows).toHaveLength(0);
    const reactivatedAdmins = await context.db.execute(
      sql`select 1 from users where id in (${admin?.id}, ${doctor?.id}) and deactivated_at is null`,
    );
    expect(reactivatedAdmins.rows).toHaveLength(0);
    const me = await request(context.app).get('/api/me').set(as(visitor));
    expect((me.body as { roles: string[] }).roles).toEqual(['patient']);
    const revoked = await context.db.execute(sql`select 1 from integration_clients where revoked_at is not null`);
    expect(revoked.rows).toHaveLength(0);
    const clients = await context.db.execute(sql`select 1 from integration_clients where name = 'Laboratório Visitante'`);
    expect(clients.rows).toHaveLength(0);
  });

  it('still deactivates and reactivates patients', async () => {
    const context = await seeded();
    const token = await exampleToken(context.app);
    await createPatient(context, 'visitante@email.com');
    const [patient] = (await context.db.execute(sql`select id from users where email = 'visitante@email.com'`))
      .rows as { id: string }[];
    const post = (path: string) => request(context.app).post(path).set(as(token));

    expect((await post(`/api/admin/users/${patient?.id}/deactivate`)).status).toBe(200);
    const response = await post(`/api/admin/users/${patient?.id}/reactivate`);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ deactivatedAt: null });
  });

  it('cannot correct the CPF of another account but still renames it', async () => {
    const context = await seeded();
    const token = await exampleToken(context.app);
    await createPatient(context, 'visitante@email.com');
    const [patient] = (
      await context.db.execute(sql`select id, cpf from users where email = 'visitante@email.com'`)
    ).rows as { id: string; cpf: string }[];
    const patch = (body: object) =>
      request(context.app).patch(`/api/admin/users/${patient?.id}`).set(as(token)).send(body);

    expectRestricted(await patch({ cpf: '529.982.247-25' }));
    expect((await patch({ fullName: 'Visitante Renomeado' })).status).toBe(200);

    const { rows } = await context.db.execute(sql`select cpf from users where id = ${patient?.id}`);
    expect(rows).toEqual([{ cpf: patient?.cpf }]);
  });

  it('is created again when a visitor removed it', async () => {
    const context = await seeded();
    await context.db.execute(sql`delete from sessions where user_id = ${EXAMPLE_MULTI_ID}`);
    await context.db.execute(sql`delete from doctor_profiles where user_id = ${EXAMPLE_MULTI_ID}`);
    await context.db.execute(sql`delete from users where id = ${EXAMPLE_MULTI_ID}`);

    expect(await context.modules.seed.service.restoreExample()).toBe(true);

    expect((await login(context.app, credentials)).status).toBe(200);
  });

  it('does not touch another account that took its e-mail and fails so the next run tries again', async () => {
    const context = await seeded();
    await context.db.execute(sql`update users set email = 'livre@pessoa.com' where id = ${EXAMPLE_MULTI_ID}`);
    await context.db.execute(sql`
      insert into users (full_name, email, password_hash) values ('Outra Pessoa', ${EXAMPLE_MULTI.email}, 'x')
    `);

    await expect(context.modules.seed.service.restoreExample()).rejects.toThrow();

    expect(await context.modules.seed.service.seedMultiProfile()).toHaveLength(1);
    const other = await context.db.execute<{ full_name: string }>(
      sql`select full_name from users where email = ${EXAMPLE_MULTI.email}`,
    );
    expect(other.rows[0]?.full_name).toBe('Outra Pessoa');
  });

  it('cannot change its own password', async () => {
    const context = await seeded();
    const token = await exampleToken(context.app);

    const response = await request(context.app)
      .post('/api/me/password')
      .set(as(token))
      .send({ currentPassword: EXAMPLE_MULTI.password, password: 'outra-senha-123', passwordConfirmation: 'outra-senha-123' });

    expectRestricted(response);
    expect((await login(context.app, credentials)).status).toBe(200);
  });

  it('cannot rename or deactivate the unit and specialty of its doctor profile', async () => {
    const context = await seeded();
    const token = await exampleToken(context.app);
    const patch = (path: string, body: object) => request(context.app).patch(path).set(as(token)).send(body);
    const unit = `/api/admin/units/${await idOf(context, 'units', EXAMPLE_MULTI_PROFILE.unit)}`;
    const specialty = `/api/admin/specialties/${await idOf(context, 'specialties', EXAMPLE_MULTI_PROFILE.specialty)}`;

    for (const response of [
      await patch(unit, { isActive: false }),
      await patch(unit, { name: 'Unidade Visitante' }),
      await patch(specialty, { isActive: false }),
      await patch(specialty, { name: 'Especialidade Visitante' }),
    ]) {
      expectRestricted(response);
    }

    expect((await patch(unit, { phone: '+551100001111' })).status).toBe(200);
    expect((await patch(specialty, { appointmentDurationMin: 20 })).status).toBe(200);
    const other = `/api/admin/units/${await idOf(context, 'units', 'Unidade Central')}`;
    expect((await patch(other, { name: 'Unidade Centro' })).status).toBe(200);
  });

  it('reactivates the unit and specialty of its doctor profile', async () => {
    const context = await seeded();
    await context.db.execute(sql`update units set is_active = false where name = ${EXAMPLE_MULTI_PROFILE.unit}`);
    await context.db.execute(
      sql`update specialties set is_active = false where name = ${EXAMPLE_MULTI_PROFILE.specialty}`,
    );

    expect(await context.modules.seed.service.restoreExample()).toBe(true);

    const active = await context.db.execute(sql`
      select 1 from units u, specialties s
      where u.name = ${EXAMPLE_MULTI_PROFILE.unit} and u.is_active
        and s.name = ${EXAMPLE_MULTI_PROFILE.specialty} and s.is_active
    `);
    expect(active.rows).toHaveLength(1);
    expect(await context.modules.seed.service.restoreExample()).toBe(false);
  });

  it('takes its registry back when it is free again', async () => {
    const context = await seeded();
    await context.db.execute(sql`update doctor_profiles set registry_number = '777777' where user_id = ${EXAMPLE_MULTI_ID}`);

    expect(await context.modules.seed.service.restoreExample()).toBe(true);

    const registry = await context.db.execute<{ registry_number: string }>(
      sql`select registry_number from doctor_profiles where user_id = ${EXAMPLE_MULTI_ID}`,
    );
    expect(registry.rows[0]?.registry_number).toBe(EXAMPLE_MULTI_PROFILE.registryNumber);
  });

  it('still resets password, profiles and sessions when another doctor holds its registry', async () => {
    const context = await seeded();
    const token = await exampleToken(context.app);
    const [doctor] = (
      await context.db.execute(sql`select user_id as id from doctor_profiles where user_id <> ${EXAMPLE_MULTI_ID} limit 1`)
    ).rows as { id: string }[];
    await context.db.execute(sql`update doctor_profiles set registry_number = '777777' where user_id = ${EXAMPLE_MULTI_ID}`);
    await context.db.execute(sql`
      update doctor_profiles set registry_number = ${EXAMPLE_MULTI_PROFILE.registryNumber} where user_id = ${doctor?.id}
    `);
    await context.db.execute(sql`update users set password_hash = 'x' where id = ${EXAMPLE_MULTI_ID}`);
    await context.db.execute(sql`delete from user_roles where user_id = ${EXAMPLE_MULTI_ID} and role = 'admin'`);
    const warnings: string[] = [];

    expect(await context.modules.seed.service.restoreExample(warnings)).toBe(true);

    expect(warnings).toHaveLength(1);
    expect((await request(context.app).get('/api/me').set(as(token))).status).toBe(401);
    const response = await login(context.app, credentials);
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ user: { roles: ['admin', 'doctor', 'patient'] } });
    const holder = await context.db.execute<{ registry_number: string }>(
      sql`select registry_number from doctor_profiles where user_id = ${doctor?.id}`,
    );
    expect(holder.rows[0]?.registry_number).toBe(EXAMPLE_MULTI_PROFILE.registryNumber);
  });

  it('never sends e-mails to it, even a password reset link', async () => {
    const context = await seeded();

    await request(context.app).post('/api/password-reset/request').send({ email: EXAMPLE_MULTI.email }).expect(204);
    await context.modules.passwordReset.service.request({ email: EXAMPLE_MULTI.email }, 'pt');
    await context.mail.drain();

    expect(context.mailer.sent.filter(({ to }) => to === EXAMPLE_MULTI.email)).toHaveLength(0);
  });
});

describe('daily example account restore', () => {
  async function maintenanceWith(resetExample?: () => Promise<boolean>) {
    const clock = fixedClock(START);
    const maintenance = createMaintenance({
      db: await createTestDb(),
      clock,
      bookings: {
        expireOverdue: () => Promise.resolve(0),
        completeEndedExams: () => Promise.resolve(0),
      } as unknown as BookingsService,
      notifications: { forget: () => undefined } as unknown as NotificationsService,
      reminders: { remindUpcoming: () => Promise.resolve(0) },
      ...(resetExample && { resetExample }),
    });
    return { maintenance, clock };
  }

  it('runs at most once a day', async () => {
    const reset = vi.fn(() => Promise.resolve(true));
    const { maintenance, clock } = await maintenanceWith(reset);

    await maintenance.run();
    clock.advance(23 * 60 * 60_000);
    await maintenance.run();
    clock.advance(2 * 60 * 60_000);
    await maintenance.run();

    expect(reset).toHaveBeenCalledTimes(2);
  });

  it('tries again on the next run when a restore fails', async () => {
    const reset = vi.fn().mockRejectedValueOnce(new Error('database down')).mockResolvedValue(true);
    const { maintenance } = await maintenanceWith(reset);

    expect((await maintenance.run()).exampleRestored).toBe(false);
    expect((await maintenance.run()).exampleRestored).toBe(true);
  });

  it('stays off without the flag', async () => {
    const { maintenance } = await maintenanceWith();

    expect((await maintenance.run()).exampleRestored).toBe(false);
  });
});

describe('example accounts limits', () => {
  const policyOf = async (context: Seeded, token: string) => {
    const { updatedAt: _updatedAt, ...policy } = (
      await request(context.app).get('/api/admin/policy').set(as(token)).expect(200)
    ).body as Record<string, unknown>;
    return policy;
  };

  it('cannot shorten the retention periods the cleanup job purges with', async () => {
    const context = await seeded();
    const token = await exampleToken(context.app);
    const policy = await policyOf(context, token);
    const put = (body: object) => request(context.app).put('/api/admin/policy').set(as(token)).send(body);

    expectRestricted(await put({ ...policy, auditRetentionDays: 30 }));
    expectRestricted(await put({ ...policy, notificationRetentionDays: 7 }));

    expect(await policyOf(context, token)).toEqual(policy);
  });

  it('still edits the rest of the policy and saves the retention periods unchanged', async () => {
    const context = await seeded();
    const token = await exampleToken(context.app);
    const policy = await policyOf(context, token);

    const response = await request(context.app)
      .put('/api/admin/policy')
      .set(as(token))
      .send({ ...policy, reminderLeadHours: 12 });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      reminderLeadHours: 12,
      auditRetentionDays: policy.auditRetentionDays,
      notificationRetentionDays: policy.notificationRetentionDays,
    });
  });

  it.each([
    ['admin', EXAMPLE_MULTI],
    ['patient', EXAMPLE_PATIENT],
    ['doctor', EXAMPLE_DOCTOR],
  ])('keeps the %s example account from changing its own details or password', async (_role, account) => {
    const context = await seeded();
    const { token, user } = (await login(context.app, { email: account.email, password: account.password })).body as {
      token: string;
      user: { fullName: string };
    };
    const patch = (body: object) => request(context.app).patch('/api/me').set(as(token)).send(body);

    expectRestricted(await patch({ fullName: 'Outro Nome' }));
    expectRestricted(await patch({ phone: '(11) 98765-4321' }));
    expectRestricted(await patch({ sex: 'female', birthDate: '1990-01-01' }));
    expectRestricted(
      await request(context.app)
        .post('/api/me/password')
        .set(as(token))
        .send({ currentPassword: account.password, password: 'outra-senha-123', passwordConfirmation: 'outra-senha-123' }),
    );

    const second = ((await login(context.app, { email: account.email, password: account.password })).body as { token: string })
      .token;
    const sessions = (await request(context.app).get('/api/me/sessions').set(as(token)).expect(200)).body as { id: string }[];
    const other = sessions[0]?.id;
    const send = (method: 'delete' | 'post', path: string, body?: object) => request(context.app)[method](path).set(as(token)).send(body);
    expectRestricted(await send('post', '/api/me/deletion', { currentPassword: account.password, confirmation: 'EXCLUIR' }));
    expectRestricted(await send('delete', '/api/me/sessions'));
    expectRestricted(await send('delete', '/api/me/sessions/others'));
    expectRestricted(await send('delete', `/api/me/sessions/${other}`));
    expect((await request(context.app).get('/api/me').set(as(second))).status).toBe(200);

    expect((await patch({ fullName: user.fullName, locale: 'en' })).status).toBe(200);
    expect((await login(context.app, { email: account.email, password: account.password })).status).toBe(200);
  });

  it('lets other accounts change their own details and password', async () => {
    const context = await seeded();
    const token = await createPatient(context, 'visitante@email.com');

    const renamed = await request(context.app).patch('/api/me').set(as(token)).send({ fullName: 'Visitante Renomeado' });

    expect(renamed.status).toBe(200);
    expect(renamed.body).toMatchObject({ fullName: 'Visitante Renomeado' });
  });

  it('can still manage other accounts, send password resets and publish announcements', async () => {
    const context = await seeded();
    const token = await exampleToken(context.app);
    await createPatient(context, 'visitante@email.com');
    const [patient] = (await context.db.execute(sql`select id from users where email = 'visitante@email.com'`))
      .rows as { id: string }[];

    const reset = await request(context.app).post(`/api/admin/users/${patient?.id}/password-reset`).set(as(token));
    const announcement = await request(context.app)
      .post('/api/admin/announcements')
      .set(as(token))
      .send({ title: 'Aviso', body: 'Texto do aviso.', audienceRoles: ['patient'] });
    const renamed = await request(context.app)
      .patch(`/api/admin/users/${patient?.id}`)
      .set(as(token))
      .send({ fullName: 'Outro Nome' });

    expect(reset.status).toBe(202);
    expect(announcement.status).toBe(201);
    expect(renamed.status).toBe(200);
  });
});
