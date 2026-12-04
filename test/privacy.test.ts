import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { users } from '@/database/schema/users.js';
import { runWithLocale } from '@/lib/locale-context.js';
import { ANONYMIZED_NAME } from '@/modules/privacy/privacy.repository.js';
import { shownName } from '@/modules/users/user.repository.js';
import { EXAMPLE_MULTI } from '@/modules/seed/seed.data.js';
import { insertAppointment } from './support/report-bookings.js';
import { createDoctor, doctorNamed, listDoctors, setupClinic, type Clinic, type Doctor } from './support/doctors.js';
import { as, createAdmin, createPatient, login, registerAndLogin, signUp } from './support/users.js';

const MONDAY_FIRST_SLOT = '2026-11-23T11:00:00.000Z';
const TUESDAY_FIRST_SLOT = '2026-11-24T11:00:00.000Z';
const WEDNESDAY_FIRST_SLOT = '2026-11-25T11:00:00.000Z';

let context: Clinic;
let carlos: Doctor;
let admin: string;
let example: string;

beforeAll(async () => {
  context = await setupClinic();
  carlos = await doctorNamed(context, 'Dr. Carlos Mendes');
  admin = await createAdmin(context, 'admin.privacidade@email.com');
  await context.modules.seed.service.seedMultiProfile();
  const exampleLogin = await login(context.app, { email: EXAMPLE_MULTI.email, password: EXAMPLE_MULTI.password });
  example = (exampleLogin.body as { token: string }).token;
}, 60_000);

const book = (token: string, startsAt: string) =>
  request(context.app)
    .post('/api/appointments')
    .set(as(token))
    .send({ doctorId: carlos.id, specialtyId: carlos.specialty.id, visitType: 'routine', startsAt, notes: 'Dor de cabeça' })
    .expect(201)
    .then((response) => response.body as { id: string });

const exportData = (token: string, language = 'pt-BR') =>
  request(context.app).get('/api/me/data-export').set(as(token)).set('Accept-Language', language);

const deleteAccount = (token: string, body: Record<string, unknown> = {}, app = context.app) =>
  request(app)
    .post('/api/me/deletion')
    .set(as(token))
    .send({ currentPassword: 'senha-segura-123', confirmation: 'EXCLUIR', ...body });

const userIdOf = async (email: string) =>
  (await context.db.execute<{ id: string }>(sql`select id from users where email = ${email}`)).rows[0]?.id ?? '';

interface ExportDocument {
  format: string;
  version: number;
  account: { profile: { email: string; fullName: string }; roles: { role: string }[]; termsAccepted: unknown[] };
  sessions: Record<string, unknown>[];
  emailPreferences: unknown[];
  pushSubscriptions: Record<string, unknown>[];
  bookings: { id: string; doctorName: string | null; notes: string | null; events: Record<string, unknown>[] }[];
  healthMetrics: unknown[];
  examResults: unknown[];
  notifications: unknown[];
  visitRatings: Record<string, unknown>[];
  clinicalDocuments: Record<string, unknown>[];
}

describe('GET /api/me/data-export', () => {
  it('requires a session', async () => {
    expect((await request(context.app).get('/api/me/data-export')).status).toBe(401);
  });

  it('downloads only the account own data as an uncached JSON attachment and audits it', async () => {
    const token = await signUp(context.app, 'exporta@email.com', 'Paula Exporta');
    const other = await signUp(context.app, 'outra@email.com', 'Outra Pessoa');
    const own = await book(token, MONDAY_FIRST_SLOT);
    const foreign = await book(other, TUESDAY_FIRST_SLOT);
    await request(context.app)
      .patch('/api/me/email-preferences')
      .set(as(token))
      .send({ preferences: [{ topic: 'booking_reminder', enabled: false }] });
    const browser = { endpoint: 'https://fcm.googleapis.com/fcm/send/exports', keys: { p256dh: 'p256dh-secret', auth: 'auth-secret' } };
    await request(context.app).put('/api/notifications/push/subscription').set(as(token)).send(browser).expect(204);

    const response = await exportData(token);

    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['content-type']).toContain('application/json');
    expect(response.headers['content-disposition']).toBe('attachment; filename=meus-dados-2026-11-20.json');
    const document = JSON.parse(response.text) as ExportDocument;
    expect(document).toMatchObject({ format: 'saudemais.personal-data', version: 1 });
    expect(document.account.profile).toMatchObject({ email: 'exporta@email.com', fullName: 'Paula Exporta' });
    expect(document.account.roles).toEqual([expect.objectContaining({ role: 'patient' })]);
    expect(document.account.termsAccepted).toHaveLength(1);
    expect(document.sessions.length).toBeGreaterThan(0);
    expect(JSON.stringify(document.sessions)).not.toMatch(/token/i);
    expect(document.emailPreferences).toEqual([expect.objectContaining({ topic: 'booking_reminder', enabled: false })]);
    expect(document.pushSubscriptions).toEqual([
      { endpoint: browser.endpoint, createdAt: expect.any(String) as unknown },
    ]);
    expect(response.text).not.toContain('p256dh-secret');
    expect(response.text).not.toContain('auth-secret');
    expect(document.bookings.map(({ id }) => id)).toEqual([own.id]);
    expect(document.bookings[0]).toMatchObject({ doctorName: 'Dr. Carlos Mendes', notes: 'Dor de cabeça' });
    expect(document.bookings[0]?.events).toEqual([expect.objectContaining({ eventType: 'created', actorType: 'patient' })]);
    expect(document.bookings[0]?.events[0]).not.toHaveProperty('actorUserId');
    expect(response.text).not.toContain(foreign.id);
    expect(response.text).not.toContain('outra@email.com');
    const audit = await context.db.execute<{ action: string }>(
      sql`select action from audit_logs where entity_id = ${await userIdOf('exporta@email.com')}`,
    );
    expect(audit.rows).toEqual([{ action: 'user.data_exported' }]);
  });

  it('names the file in the request language and allows three exports an hour per account', async () => {
    const token = await signUp(context.app, 'limite.exporta@email.com');

    const first = await exportData(token, 'en');
    await exportData(token);
    await exportData(token);
    const fourth = await exportData(token);

    expect(first.headers['content-disposition']).toBe('attachment; filename=my-data-2026-11-20.json');
    expect(fourth.status).toBe(429);
    expect(fourth.body).toMatchObject({ code: 'TOO_MANY_REQUESTS' });
  });
});

describe('POST /api/me/deletion', () => {
  it('requires the confirmation word and the current password', async () => {
    const token = await signUp(context.app, 'confere@email.com');

    const wrongWord = await deleteAccount(token, { confirmation: 'apagar' });
    const wrongPassword = await deleteAccount(token, { currentPassword: 'outra-senha-999', confirmation: 'delete' });

    expect(wrongWord.status).toBe(400);
    expect(wrongWord.body).toMatchObject({ fields: { confirmation: 'Digite EXCLUIR para confirmar.' } });
    expect(wrongPassword.status).toBe(422);
    expect(wrongPassword.body).toMatchObject({ code: 'INVALID_CURRENT_PASSWORD' });
    expect((await request(context.app).get('/api/me').set(as(token))).status).toBe(200);
  });

  it('refuses the last active administrator and the example account', async () => {
    const adminId = await userIdOf('admin.privacidade@email.com');
    const others = await context.db.execute<{ id: string }>(sql`
      update users set deactivated_at = now()
      where id <> ${adminId} and deactivated_at is null
        and exists (select 1 from user_roles r where r.user_id = users.id and r.role = 'admin')
      returning id
    `);
    const asLastAdmin = await deleteAccount(admin);
    for (const { id } of others.rows) await context.db.execute(sql`update users set deactivated_at = null where id = ${id}`);
    const asExample = await deleteAccount(example, { currentPassword: EXAMPLE_MULTI.password });

    expect(others.rows.length).toBeGreaterThan(0);
    expect(asLastAdmin.status).toBe(409);
    expect(asLastAdmin.body).toMatchObject({ code: 'ACCOUNT_DELETION_NOT_ALLOWED' });
    expect(asExample.status).toBe(403);
    expect(asExample.body).toMatchObject({ code: 'EXAMPLE_ACCOUNT_RESTRICTED' });
  });

  it('deletes an administrator account while another administrator is active', async () => {
    const token = await createAdmin(context, 'admin.sai@email.com');
    const id = await userIdOf('admin.sai@email.com');

    const response = await deleteAccount(token);

    expect(response.status).toBe(204);
    const user = await context.db.execute<{ full_name: string; anonymized_at: Date | null }>(
      sql`select full_name, anonymized_at from users where id = ${id}`,
    );
    expect(user.rows[0]?.full_name).toBe(ANONYMIZED_NAME);
    expect(user.rows[0]?.anonymized_at).not.toBeNull();
  });

  it('deletes a doctor account, cancels the visits it would attend and keeps the name on the records', async () => {
    const email = 'medica.exclusao@email.com';
    const { token: doctorToken, doctor } = await createDoctor(context, email, 'Dra. Helena Exclui', '445566');
    const id = await userIdOf(email);
    const patient = await createPatient(context, 'paciente.da.helena@email.com');
    const visit = (
      await request(context.app)
        .post('/api/appointments')
        .set(as(patient))
        .send({ doctorId: doctor.id, specialtyId: doctor.specialty.id, visitType: 'routine', startsAt: TUESDAY_FIRST_SLOT })
        .expect(201)
    ).body as { id: string };

    const response = await deleteAccount(doctorToken);

    expect(response.status).toBe(204);
    const user = await context.db.execute<Record<string, unknown>>(
      sql`select full_name, email, cpf, deactivated_at, anonymized_at from users where id = ${id}`,
    );
    expect(user.rows[0]).toMatchObject({ full_name: 'Dra. Helena Exclui', email: `deleted-${id}@anonymized.invalid`, cpf: null });
    expect(user.rows[0]?.anonymized_at).not.toBeNull();
    const cancelled = await context.db.execute<Record<string, unknown>>(
      sql`select status, cancelled_by_role, cancel_reason from bookings where id = ${visit.id}`,
    );
    expect(cancelled.rows[0]).toEqual({
      status: 'cancelled',
      cancelled_by_role: 'doctor',
      cancel_reason: 'O médico encerrou a conta na clínica.',
    });
    const patientNotice = await context.db.execute<{ type: string }>(sql`
      select n.type from notifications n join bookings b on b.id = n.booking_id
      where n.booking_id = ${visit.id} and n.user_id = b.patient_id and n.type = 'appointment_cancelled'
    `);
    expect(patientNotice.rows).toHaveLength(1);
    expect((await listDoctors(context, patient, { search: 'Helena Exclui' })).body).toMatchObject({ total: 0 });
  });

  it('cancels future bookings, keeps the records under a pseudonymized account and says goodbye by e-mail', async () => {
    const email = 'despedida@email.com';
    const token = await signUp(context.app, email, 'Bruna Despedida');
    const id = await userIdOf(email);
    const booking = await book(token, WEDNESDAY_FIRST_SLOT);
    await request(context.app)
      .patch('/api/me/email-preferences')
      .set(as(token))
      .send({ preferences: [{ topic: 'booking_reminder', enabled: false }] });
    await request(context.app)
      .put('/api/notifications/push/subscription')
      .set(as(token))
      .send({ endpoint: 'https://fcm.googleapis.com/fcm/send/despedida', keys: { p256dh: 'p256dh', auth: 'auth' } })
      .expect(204);

    const response = await deleteAccount(token, { confirmation: ' excluir ' });

    expect(response.status).toBe(204);
    const user = await context.db.execute<Record<string, unknown>>(
      sql`select full_name, email, phone, birth_date, cpf, sex, locale, deactivated_at, anonymized_at from users where id = ${id}`,
    );
    expect(user.rows[0]).toMatchObject({
      full_name: ANONYMIZED_NAME,
      email: `deleted-${id}@anonymized.invalid`,
      phone: null,
      birth_date: null,
      cpf: null,
      sex: null,
      locale: null,
    });
    expect(user.rows[0]?.anonymized_at).not.toBeNull();
    expect(user.rows[0]?.deactivated_at).not.toBeNull();
    const kept = await context.db.execute<Record<string, unknown>>(
      sql`select patient_id, status, cancelled_by_role, cancel_reason from bookings where id = ${booking.id}`,
    );
    expect(kept.rows[0]).toEqual({
      patient_id: id,
      status: 'cancelled',
      cancelled_by_role: 'patient',
      cancel_reason: 'O paciente excluiu a conta.',
    });
    const doctorNotice = await context.db.execute<{ params: Record<string, unknown> }>(sql`
      select params from notifications
      where booking_id = ${booking.id} and user_id = ${carlos.id} and type = 'appointment_cancelled_by_patient'
    `);
    expect(doctorNotice.rows).toEqual([{ params: expect.objectContaining({ cancelledByRole: 'patient' }) as unknown }]);
    const leftovers = await context.db.execute<{ total: number }>(sql`
      select (select count(*) from sessions where user_id = ${id})
        + (select count(*) from email_preferences where user_id = ${id})
        + (select count(*) from notifications where user_id = ${id})
        + (select count(*) from push_subscriptions where user_id = ${id})
        + (select count(*) from password_reset_tokens where user_id = ${id})
        + (select count(*) from attendance_tokens where booking_id = ${booking.id}) as total
    `);
    expect(Number(leftovers.rows[0]?.total)).toBe(0);
    const audit = await context.db.execute<{ action: string }>(
      sql`select action from audit_logs where entity_id = ${id} and action = 'user.anonymized'`,
    );
    expect(audit.rows).toHaveLength(1);
    expect((await request(context.app).get('/api/me').set(as(token))).status).toBe(401);
    const relogin = await login(context.app, { email });
    expect(relogin.status).toBe(401);
    expect(relogin.body).toMatchObject({ code: 'INVALID_CREDENTIALS' });
    const farewell = await vi.waitFor(async () => {
      await context.mail.drain();
      const sent = context.mailer.sent.find((message) => message.to === email && message.subject.includes('excluída'));
      if (!sent) throw new Error('No farewell e-mail');
      return sent;
    });
    expect(farewell.text).toContain('/privacidade');
    await context.db.transaction((tx) =>
      context.modules.notifications.service.notify(tx, [
        {
          userId: id,
          audienceRole: 'patient',
          type: 'appointment_confirmed',
          bookingId: booking.id,
          params: { startsAt: WEDNESDAY_FIRST_SLOT },
        },
      ]),
    );
    const late = await context.db.execute(sql`select 1 from notifications where user_id = ${id}`);
    expect(late.rows).toHaveLength(0);
  });

  it('exports and keeps the ratings and clinical documents of the account', async () => {
    const email = 'registros.privacidade@email.com';
    const token = await signUp(context.app, email, 'Davi Registros');
    const id = await userIdOf(email);
    await insertAppointment(context.db, '2026-11-16T13:00:00Z', 'completed', { email });
    const booked = await context.db.execute<{ id: string }>(sql`select id from bookings where patient_id = ${id}`);
    const bookingId = booked.rows[0]?.id ?? '';
    const certificate = { startDate: '2026-11-16', days: 2, includeCid: false, cid: null, note: null };
    await context.db.execute(sql`
      insert into visit_ratings (booking_id, score, tags, comment, comment_source_locale)
      values (${bookingId}, 5, array['clarity']::text[], 'Explicou tudo com calma', 'pt')
    `);
    await context.db.execute(sql`
      insert into clinical_documents (booking_id, doctor_id, patient_id, kind, payload, verification_code, locale, issued_at)
      values (${bookingId}, ${carlos.id}, ${id}, 'certificate', ${JSON.stringify(certificate)}::jsonb, 'DOC-PRV7K2', 'pt',
        '2026-11-16T13:30:00Z')
    `);

    const exported = (await exportData(token).expect(200)).body as ExportDocument;

    expect(exported.visitRatings).toEqual([
      expect.objectContaining({ bookingId, score: 5, tags: ['clarity'], comment: 'Explicou tudo com calma' }),
    ]);
    expect(exported.clinicalDocuments).toEqual([
      expect.objectContaining({
        bookingId,
        kind: 'certificate',
        payload: certificate,
        verificationCode: 'DOC-PRV7K2',
        revokedAt: null,
        doctor: expect.objectContaining({ fullName: 'Dr. Carlos Mendes' }) as unknown,
      }),
    ]);

    await deleteAccount(token).expect(204);

    const kept = await context.db.execute<{ documents: number; ratings: number }>(sql`
      select (select count(*) from clinical_documents where patient_id = ${id} and payload = ${JSON.stringify(certificate)}::jsonb) as documents,
        (select count(*) from visit_ratings where booking_id = ${bookingId}) as ratings
    `);
    expect(Number(kept.rows[0]?.documents)).toBe(1);
    expect(Number(kept.rows[0]?.ratings)).toBe(1);
  });

  it('lets the same e-mail sign up again and keeps the deleted account locked for admins', async () => {
    const email = 'volta@email.com';
    const token = await signUp(context.app, email, 'Clara Volta');
    const id = await userIdOf(email);
    await deleteAccount(token).expect(204);

    const again = await registerAndLogin(context.app, {}, { email, fullName: 'Clara Volta' });
    const detail = await request(context.app).get(`/api/admin/users/${id}`).set(as(admin));
    const reactivate = await request(context.app).post(`/api/admin/users/${id}/reactivate`).set(as(admin));
    const rename = await request(context.app).patch(`/api/admin/users/${id}`).set(as(admin)).send({ fullName: 'Nova' });
    const reset = await request(context.app).post(`/api/admin/users/${id}/password-reset`).set(as(admin));
    const audit = await request(context.app)
      .get('/api/admin/audit-logs')
      .query({ entityType: 'user', entityId: id })
      .set(as(admin));

    expect(again).toEqual(expect.any(String));
    expect(await userIdOf(email)).not.toBe(id);
    expect(detail.body).toMatchObject({ fullName: ANONYMIZED_NAME, anonymizedAt: expect.any(String) as unknown });
    expect(reactivate.status).toBe(409);
    expect(reactivate.body).toMatchObject({ code: 'ACCOUNT_ANONYMIZED' });
    expect(rename.status).toBe(409);
    expect(reset.status).toBe(409);
    expect(reset.body).toMatchObject({ code: 'ACCOUNT_ANONYMIZED' });
    const nameIn = (locale: 'pt' | 'en') =>
      runWithLocale(locale, () => context.db.select({ name: shownName() }).from(users).where(eq(users.id, id)));
    expect(await nameIn('pt')).toEqual([{ name: 'Conta excluída' }]);
    expect(await nameIn('en')).toEqual([{ name: 'Deleted account' }]);
    expect((audit.body as { items: { action: string; actor: unknown }[] }).items).toContainEqual(
      expect.objectContaining({ action: 'user.anonymized', actor: null }),
    );
  });
});

describe('doctor agenda search after an account deletion', () => {
  it('does not match the kept name of a deleted doctor who booked as a patient', async () => {
    const clinic = await setupClinic();
    const { token: agendaOwner } = await createDoctor(clinic, 'medico.busca@email.com', 'Dr. Busca Agenda', '556677');
    const { token: both } = await createDoctor(clinic, 'medica.dupla@email.com', 'Dra. Marta Dupla', '556678');
    await insertAppointment(clinic.db, '2026-11-16T13:00:00Z', 'completed', {
      doctor: 'Dr. Busca Agenda',
      email: 'medica.dupla@email.com',
    });
    const search = (term: string) =>
      request(clinic.app)
        .get('/api/doctor/appointments')
        .query({ tab: 'all', search: term })
        .set(as(agendaOwner))
        .set('Accept-Language', 'pt-BR');
    expect((await search('Marta Dupla').expect(200)).body).toMatchObject({ total: 1 });

    await deleteAccount(both, {}, clinic.app).expect(204);

    expect((await search('Marta Dupla').expect(200)).body).toMatchObject({ total: 0 });
    const masked = await search('Conta excluída').expect(200);
    expect(masked.body).toMatchObject({ total: 1, items: [{ patient: { fullName: 'Conta excluída' } }] });
  }, 60_000);
});
