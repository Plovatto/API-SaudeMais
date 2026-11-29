import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { attendanceTokens, bookingEvents, bookings, notifications, settings, users } from '@/database/schema/index.js';
import { lockSeen, moveBooking } from '@/modules/bookings/bookings.repository.js';
import { hashToken } from '@/modules/users/user.token.js';
import { createDoctor, doctorNamed, setupClinic, type Clinic } from './support/doctors.js';
import { insertExam, offerOf } from './support/exams.js';
import { as, HOUR, registerAndLogin, registration } from './support/users.js';

const MINUTE = 60_000;
const PATIENT_EMAIL = registration().email;
const UNKNOWN_TOKEN = 'A'.repeat(43);

let context: Clinic;

beforeEach(async () => {
  context = await setupClinic();
}, 60_000);

const later = (ms: number) => new Date(context.clock.now().getTime() + ms);
const post = (path: string, body: object) => request(context.app).post(`/api/attendance/${path}`).send(body);

async function patientId(email = PATIENT_EMAIL): Promise<string> {
  const [row] = await context.db.select({ id: users.id }).from(users).where(eq(users.email, email));
  if (!row) throw new Error(`${email} does not exist`);
  return row.id;
}

async function appointment(startsAt: Date, doctorName = 'Dr. Carlos Mendes'): Promise<string> {
  const doctor = await doctorNamed(context, doctorName);
  const [row] = await context.db
    .insert(bookings)
    .values({
      kind: 'appointment',
      patientId: await patientId(),
      unitId: doctor.unit.id,
      doctorId: doctor.id,
      specialtyId: doctor.specialty.id,
      visitType: 'routine',
      startsAt,
      endsAt: new Date(startsAt.getTime() + 30 * MINUTE),
      status: 'confirmed',
    })
    .returning({ id: bookings.id });
  return row?.id ?? '';
}

async function remindedToken(): Promise<string> {
  await context.modules.maintenance.run();
  await context.mail.drain();
  const mail = context.mailer.sent.filter(({ to }) => to === PATIENT_EMAIL).at(-1);
  const token = /presenca#token=([A-Za-z0-9_-]{43})/.exec(mail?.text ?? '')?.[1];
  if (!token) throw new Error('reminder without attendance link');
  return token;
}

async function bookingRow(id: string) {
  const [row] = await context.db.select().from(bookings).where(eq(bookings.id, id));
  return row;
}

type Body = Record<string, unknown> & { code?: string; attendanceConfirmedAt?: string | null };
const bodyOf = (response: { body: unknown }) => response.body as Body;
const firstOf = (response: { body: unknown }, list: 'items' | 'upcoming') => (response.body as Record<string, Body[]>)[list]?.[0];

const attendanceEvents = (id: string) =>
  context.db.$count(
    bookingEvents,
    and(eq(bookingEvents.bookingId, id), eq(bookingEvents.eventType, 'attendance_confirmed')),
  );

describe('attendance link in the reminder', () => {
  it('sends confirm and cancel links and keeps only the hash of the token, valid until the booking starts', async () => {
    const startsAt = later(3 * HOUR);
    const id = await appointment(startsAt);

    const token = await remindedToken();

    const [stored] = await context.db.select().from(attendanceTokens).where(eq(attendanceTokens.bookingId, id));
    expect(stored?.tokenHash).toBe(hashToken(token));
    expect(stored?.expiresAt).toEqual(startsAt);
    const mail = context.mailer.sent.find(({ to }) => to === PATIENT_EMAIL);
    expect(mail?.text).toContain(`presenca#token=${token}&action=cancel`);
  });

  it('shows a minimal summary without changing anything', async () => {
    const id = await appointment(later(3 * HOUR));
    const token = await remindedToken();

    const response = await post('preview', { token }).expect(200);

    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toEqual({
      kind: 'appointment',
      startsAt: later(3 * HOUR).toISOString(),
      endsAt: later(3 * HOUR + 30 * MINUTE).toISOString(),
      doctor: { fullName: 'Dr. Carlos Mendes', specialty: expect.any(String) as unknown },
      examType: null,
      unit: { name: expect.any(String) as unknown, address: expect.any(String) as unknown },
      attendanceConfirmedAt: null,
      lateCancellation: true,
    });
    expect((await bookingRow(id))?.attendanceConfirmedAt).toBeNull();
  });

  it('summarizes an exam by its name and confirms it like an appointment', async () => {
    const offer = await offerOf(context, 'Unidade Central', 'hemograma');
    const { id } = await insertExam(context, { ...offer, patientId: await patientId(), startsAt: later(4 * HOUR) });
    const token = await remindedToken();

    const preview = await post('preview', { token }).expect(200);
    await post('confirm', { token }).expect(200);

    expect(preview.body).toMatchObject({ kind: 'exam', doctor: null, examType: { name: expect.any(String) as unknown } });
    expect((await bookingRow(id))?.attendanceConfirmedAt).toEqual(context.clock.now());
  });

  it('confirms attendance once, however many times the link is used', async () => {
    const id = await appointment(later(3 * HOUR));
    const token = await remindedToken();

    const confirmedAt = context.clock.now().toISOString();
    const first = await post('confirm', { token }).expect(200);
    context.clock.advance(MINUTE);
    const second = await post('confirm', { token }).expect(200);

    expect(first.body).toMatchObject({ attendanceConfirmedAt: confirmedAt });
    expect(bodyOf(second).attendanceConfirmedAt).toBe(bodyOf(first).attendanceConfirmedAt);
    expect((await bookingRow(id))?.status).toBe('confirmed');
    expect(await attendanceEvents(id)).toBe(1);
  });

  it('cancels like the patient would, once, telling the doctor and clearing the attendance', async () => {
    await createDoctor(context, 'rita.att@email.com', 'Dra. Rita Presenca', '77711');
    const id = await appointment(later(3 * HOUR), 'Dra. Rita Presenca');
    const token = await remindedToken();
    await post('confirm', { token }).expect(200);

    await post('cancel', { token, reason: 'Imprevisto no trabalho.' }).expect(204);

    const row = await bookingRow(id);
    expect(row).toMatchObject({
      status: 'cancelled',
      cancelledByRole: 'patient',
      lateCancellation: true,
      cancelReason: 'Imprevisto no trabalho.',
      attendanceConfirmedAt: null,
    });
    const notices = await context.db.select().from(notifications).where(eq(notifications.bookingId, id));
    expect(notices.map(({ type }) => type)).toEqual(['appointment_cancelled_by_patient']);
    expect(bodyOf(await post('cancel', { token }).expect(409)).code).toBe('ATTENDANCE_LINK_EXPIRED');
    expect((await post('preview', { token }).expect(409)).body).not.toHaveProperty('kind');
  });

  it('does not mark the cancellation as late outside the policy window', async () => {
    await context.db.update(settings).set({ reminderLeadHours: 48 });
    const id = await appointment(later(30 * HOUR));
    const token = await remindedToken();

    expect(bodyOf(await post('preview', { token }).expect(200)).lateCancellation).toBe(false);
    await post('cancel', { token }).expect(204);
    expect((await bookingRow(id))?.lateCancellation).toBe(false);
  });

  it('refuses unknown and malformed tokens without revealing anything', async () => {
    const unknown = await post('preview', { token: UNKNOWN_TOKEN }).expect(400);
    const malformed = await post('confirm', { token: 'abc' }).expect(400);

    expect(bodyOf(unknown).code).toBe('INVALID_ATTENDANCE_TOKEN');
    expect(bodyOf(malformed).code).toBe('VALIDATION_ERROR');
  });

  it('stops accepting the link once the booking starts or is moved', async () => {
    const startsAt = later(3 * HOUR);
    const id = await appointment(startsAt);
    const token = await remindedToken();
    const moved = await appointment(later(5 * HOUR));
    const movedToken = await remindedToken();
    const patient = await patientId();
    await context.db.transaction(async (tx) => {
      const locked = await lockSeen(tx, patient, { id: moved, startsAt: later(5 * HOUR) });
      if (!locked) throw new Error('booking not found');
      await moveBooking(tx, locked, { startsAt: later(6 * HOUR), endsAt: later(6 * HOUR + 30 * MINUTE) }, patient, later(0));
    });

    expect(bodyOf(await post('confirm', { token: movedToken }).expect(409)).code).toBe('ATTENDANCE_LINK_EXPIRED');
    context.clock.advance(3 * HOUR);
    expect(bodyOf(await post('confirm', { token }).expect(409)).code).toBe('ATTENDANCE_LINK_EXPIRED');
    expect((await bookingRow(id))?.attendanceConfirmedAt).toBeNull();
  });
});

describe('attendance in the app', () => {
  const confirmOwn = (token: string, id: string, startsAt: Date) =>
    request(context.app)
      .post(`/api/patient/bookings/${id}/attendance`)
      .set(as(token))
      .send({ startsAt: startsAt.toISOString() });

  it('lets the patient confirm a confirmed future booking and shows it to the patient and the doctor', async () => {
    const { token: doctorToken } = await createDoctor(context, 'rita.app@email.com', 'Dra. Rita App', '77712');
    const startsAt = later(48 * HOUR);
    const id = await appointment(startsAt, 'Dra. Rita App');

    const before = await request(context.app).get('/api/patient/bookings').set(as(context.patient)).expect(200);
    const confirmed = await confirmOwn(context.patient, id, startsAt).expect(200);
    const again = await confirmOwn(context.patient, id, startsAt).expect(200);

    expect(firstOf(before, 'items')).toMatchObject({ attendanceConfirmedAt: null, actions: { canConfirmAttendance: true } });
    expect(confirmed.body).toEqual({ attendanceConfirmedAt: context.clock.now().toISOString() });
    expect(again.body).toEqual(confirmed.body);
    const after = await request(context.app).get('/api/patient/home').set(as(context.patient)).expect(200);
    expect(firstOf(after, 'upcoming')).toMatchObject({
      attendanceConfirmedAt: bodyOf(confirmed).attendanceConfirmedAt,
      actions: { canConfirmAttendance: false },
    });
    const agenda = await request(context.app)
      .get('/api/doctor/appointments')
      .query({ tab: 'confirmed' })
      .set(as(doctorToken))
      .expect(200);
    expect(firstOf(agenda, 'items')).toMatchObject({ id, attendanceConfirmedAt: bodyOf(confirmed).attendanceConfirmedAt });
    const detail = await request(context.app).get(`/api/appointments/${id}`).set(as(doctorToken)).expect(200);
    expect(bodyOf(detail).attendanceConfirmedAt).toBe(bodyOf(confirmed).attendanceConfirmedAt);
    expect(await attendanceEvents(id)).toBe(1);
  });

  it('answers as missing to other patients and refuses a stale time', async () => {
    const startsAt = later(48 * HOUR);
    const id = await appointment(startsAt);
    const other = await registerAndLogin(context.app, {}, { email: 'outra@email.com' });

    await confirmOwn(other, id, startsAt).expect(404);
    const stale = await confirmOwn(context.patient, id, later(49 * HOUR)).expect(409);

    expect(bodyOf(stale).code).toBe('INVALID_STATE');
    expect((await bookingRow(id))?.attendanceConfirmedAt).toBeNull();
  });
});
