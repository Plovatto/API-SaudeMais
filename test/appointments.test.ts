import { sql } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { activeFutureCounts, activeLimits } from '@/modules/bookings/bookings.repository.js';
import { EXAMPLE_DOCTOR } from '@/modules/seed/seed.data.js';
import { UNKNOWN_ID } from './support/agenda.js';
import { slot } from './support/bookings.js';
import {
  availability,
  doctorNamed,
  setupClinic,
  type Availability,
  type Clinic,
  type Doctor,
  type DoctorPage,
} from './support/doctors.js';
import { anyText, as, createAdmin, createPatient, HOUR, login, signUp, START } from './support/users.js';

interface Appointment {
  id: string;
  status: string;
  visitType: string;
  startsAt: string;
  endsAt: string;
  notes: string | null;
  patient: { id: string; fullName: string };
  doctor: { id: string; fullName: string };
  specialty: { id: string; name: string; council: string };
  unit: { id: string; name: string; address: string; phone: string };
  createdAt: string;
  events: Record<string, unknown>[];
}

const MONDAY_FIRST_SLOT = '2026-11-23T11:00:00.000Z';

let context: Clinic;
let carlos: Doctor;
let ana: Doctor;
let exampleDoctor: Doctor;
let admin: string;

beforeAll(async () => {
  context = await setupClinic();
  carlos = await doctorNamed(context, 'Dr. Carlos Mendes');
  ana = await doctorNamed(context, 'Dra. Ana Ferreira');
  exampleDoctor = await doctorNamed(context, EXAMPLE_DOCTOR.fullName);
  admin = await createAdmin(context, 'admin.teste@email.com');
}, 60_000);

const appointment = (doctor: Doctor, startsAt: string, overrides: Record<string, unknown> = {}) => ({
  doctorId: doctor.id,
  specialtyId: doctor.specialty.id,
  visitType: 'first_visit',
  startsAt,
  ...overrides,
});

const book = (token: string, body: Record<string, unknown>) =>
  request(context.app).post('/api/appointments').set(as(token)).send(body);

const show = (token: string, id: string) => request(context.app).get(`/api/appointments/${id}`).set(as(token));

describe('appointment routes', () => {
  it('require a session and the right role', async () => {
    expect((await request(context.app).post('/api/appointments').send({})).status).toBe(401);
    expect((await request(context.app).get(`/api/appointments/${UNKNOWN_ID}`)).status).toBe(401);

    const booked = await book(admin, appointment(carlos, MONDAY_FIRST_SLOT));
    const shown = await show(admin, UNKNOWN_ID);

    expect(booked.status).toBe(403);
    expect(booked.body).toMatchObject({ code: 'FORBIDDEN' });
    expect(shown.status).toBe(403);
  });
});

describe('POST /api/appointments', () => {
  it('creates a pending request on a free slot and returns its detail', async () => {
    const response = await book(
      context.patient,
      appointment(carlos, MONDAY_FIRST_SLOT, { visitType: 'routine', notes: '  Dor no peito\nao subir escadas.  ' }),
    );

    expect(response.status).toBe(201);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toEqual({
      id: anyText,
      status: 'pending',
      visitType: 'routine',
      startsAt: MONDAY_FIRST_SLOT,
      endsAt: '2026-11-23T11:30:00.000Z',
      notes: 'Dor no peito\nao subir escadas.',
      patientInstructions: null,
      patient: { id: anyText, fullName: 'Ana Maria Silva' },
      doctor: { id: carlos.id, fullName: 'Dr. Carlos Mendes' },
      specialty: carlos.specialty,
      unit: carlos.unit,
      attendanceConfirmedAt: null,
      cancellation: null,
      createdAt: START.toISOString(),
      patientActions: {
        canCancel: true,
        lateCancellation: false,
        cancelBlockedReason: null,
        canReschedule: true,
        rescheduleBlockedReason: null,
        reschedulesLeft: 2,
        canConfirmAttendance: false,
      },
      doctorActions: null,
      metrics: null,
      rating: null,
      canRate: false,
      rateUntil: null,
      events: [
        {
          type: 'created',
          actorType: 'patient',
          fromStatus: null,
          toStatus: 'pending',
          fromStartsAt: null,
          toStartsAt: null,
          createdAt: START.toISOString(),
        },
      ],
    });
  });

  it('notifies the doctor after commit and hides the slot from the availability', async () => {
    const patient = await signUp(context.app, 'notifica@email.com');
    const area = { userId: carlos.id, role: 'doctor' as const };
    const before = await context.modules.notifications.service.unreadCount(area);

    const created = (await book(patient, appointment(carlos, slot('2026-11-24', '11:00'))).expect(201))
      .body as Appointment;
    const rows = await context.db.execute<{ user_id: string; audience_role: string; type: string; params: unknown }>(
      sql`select user_id, audience_role, type, params from notifications where booking_id = ${created.id}`,
    );
    const days = (
      (await availability(context, patient, carlos.id, { from: '2026-11-24', to: '2026-11-24' }).expect(200))
        .body as Availability
    ).days;

    expect(rows.rows).toEqual([
      {
        user_id: carlos.id,
        audience_role: 'doctor',
        type: 'appointment_requested',
        params: { startsAt: '2026-11-24T11:00:00.000Z' },
      },
    ]);
    expect(await context.modules.notifications.service.unreadCount(area)).toBe(before + 1);
    expect(days[0]?.slots).toHaveLength(15);
    expect(days[0]?.slots[0]?.startsAt).toBe('2026-11-24T11:30:00.000Z');
  });

  it('answers 409 SLOT_TAKEN when the doctor is already booked', async () => {
    const first = await signUp(context.app, 'primeira@email.com');
    const second = await signUp(context.app, 'segunda@email.com');
    await book(first, appointment(carlos, slot('2026-11-25', '13:00'))).expect(201);

    const response = await book(second, appointment(carlos, slot('2026-11-25', '13:00')));

    expect(response.status).toBe(409);
    expect(response.body).toEqual({
      message: 'Este horário acabou de ser ocupado. Escolha outra vaga.',
      code: 'SLOT_TAKEN',
      fields: { startsAt: 'Este horário acabou de ser ocupado. Escolha outra vaga.' },
    });
  });

  it('answers the SLOT_TAKEN conflict in English when Accept-Language is en', async () => {
    await book(context.patient, appointment(carlos, slot('2026-11-25', '14:00'))).expect(201);

    const response = await book(context.examplePatient, appointment(carlos, slot('2026-11-25', '14:00'))).set('Accept-Language', 'en');

    expect(response.status).toBe(409);
    expect(response.body).toEqual({
      message: 'This time was just taken. Choose another slot.',
      code: 'SLOT_TAKEN',
      fields: { startsAt: 'This time was just taken. Choose another slot.' },
    });
  });

  it('answers 409 PATIENT_CONFLICT when the patient already has an overlapping booking', async () => {
    const patient = await signUp(context.app, 'conflito@email.com');
    await book(patient, appointment(carlos, slot('2026-11-26', '11:30'))).expect(201);

    const response = await book(patient, appointment(ana, slot('2026-11-26', '11:40'), { visitType: 'routine' }));

    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({
      code: 'PATIENT_CONFLICT',
      fields: { startsAt: anyText },
    });
  });

  it('books a follow-up only with a doctor already seen and a first visit only with a new one', async () => {
    const patient = await createPatient(context, 'retorno@email.com');
    const seenBefore = async (doctor: Doctor) => {
      const listed = await request(context.app).get('/api/doctors').query({ id: doctor.id }).set(as(patient)).expect(200);
      return (listed.body as DoctorPage).items[0]?.seenBefore;
    };

    const refused = await book(patient, appointment(carlos, slot('2026-12-04', '11:00'), { visitType: 'follow_up' }));
    const visit = await book(patient, appointment(carlos, slot('2026-12-04', '11:00'))).expect(201);
    const beforeVisit = await seenBefore(carlos);
    await context.db.execute(sql`update bookings set status = 'completed' where id = ${(visit.body as Appointment).id}`);
    const firstAgain = await book(patient, appointment(carlos, slot('2026-12-07', '11:00')));
    const followUp = await book(patient, appointment(carlos, slot('2026-12-07', '11:00'), { visitType: 'follow_up' }));
    const otherDoctor = await book(patient, appointment(ana, slot('2026-12-08', '11:00'), { visitType: 'follow_up' }));

    expect(refused.status).toBe(422);
    expect(refused.body).toMatchObject({ code: 'FOLLOW_UP_WITHOUT_VISIT', fields: { visitType: anyText } });
    expect(beforeVisit).toBe(false);
    expect(await seenBefore(carlos)).toBe(true);
    expect(await seenBefore(ana)).toBe(false);
    expect(firstAgain.status).toBe(422);
    expect(firstAgain.body).toMatchObject({ code: 'FIRST_VISIT_AFTER_VISIT', fields: { visitType: anyText } });
    expect(followUp.status).toBe(201);
    expect(otherDoctor.status).toBe(422);
  });

  it('answers 422 OUTSIDE_AVAILABILITY for times that are not generated slots', async () => {
    const outside = [
      slot('2026-11-23', '11:10'),
      slot('2026-11-19', '13:00'),
      slot('2026-11-22', '11:00'),
      slot('2026-11-23', '15:00'),
      slot('2027-01-25', '11:00'),
      '2026-11-20T12:30:00.000Z',
    ];

    for (const startsAt of outside) {
      const response = await book(context.patient, appointment(carlos, startsAt));
      expect(response.status, startsAt).toBe(422);
      expect(response.body).toMatchObject({ code: 'OUTSIDE_AVAILABILITY' });
    }
  });

  it('accepts the first slot right at the minimum lead time', async () => {
    const patient = await signUp(context.app, 'antecedencia@email.com');

    const response = await book(patient, appointment(carlos, '2026-11-20T13:00:00.000Z'));

    expect(response.status).toBe(201);
  });

  it('accepts the slot start with a São Paulo offset', async () => {
    const patient = await signUp(context.app, 'offset@email.com');

    const response = await book(patient, appointment(carlos, '2026-11-27T08:00:00-03:00'));

    expect(response.status).toBe(201);
    expect((response.body as Appointment).startsAt).toBe('2026-11-27T11:00:00.000Z');
  });

  it('answers 422 SPECIALTY_MISMATCH when the doctor does not have the specialty', async () => {
    const response = await book(
      context.patient,
      appointment(carlos, slot('2026-11-27', '16:00'), { specialtyId: ana.specialty.id }),
    );

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({
      code: 'SPECIALTY_MISMATCH',
      fields: { specialtyId: anyText },
    });
  });

  it('answers 422 ACTIVE_LIMIT on the sixth active future booking of a regular account', async () => {
    const patient = await signUp(context.app, 'limite@email.com');
    const times = ['11:30', '12:00', '12:30', '13:00', '13:30'];
    for (const time of times) await book(patient, appointment(carlos, slot('2026-12-01', time))).expect(201);

    const response = await book(patient, appointment(carlos, slot('2026-12-01', '14:00')));

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({ code: 'ACTIVE_LIMIT' });
  });

  it('applies the same active limit to the example patient', async () => {
    const me = await request(context.app).get('/api/me').set(as(context.examplePatient)).expect(200);
    const active = await activeFutureCounts(context.db, (me.body as { id: string }).id, context.clock.now());
    const limits = await activeLimits(context.db);
    const remaining = Math.min(
      limits.maxActiveBookings - active.appointment - active.exam,
      limits.maxActiveAppointments - active.appointment,
    );
    const times = ['11:00', '11:30', '12:00', '12:30', '13:00', '13:30'].slice(0, remaining + 1);
    const statuses = [];
    for (const time of times) {
      statuses.push((await book(context.examplePatient, appointment(exampleDoctor, slot('2026-12-02', time)))).status);
    }

    const response = await book(context.examplePatient, appointment(carlos, slot('2026-12-04', '14:00')));

    expect(statuses).toEqual([...times.slice(1).map(() => 201), 422]);
    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({ code: 'ACTIVE_LIMIT' });
  });

  it('lets any patient book the example doctor and answers 404 for unknown doctors', async () => {
    const patient = await signUp(context.app, 'qualquer@email.com');
    const booked = await book(patient, appointment(exampleDoctor, slot('2026-12-08', '11:00')));
    const unknown = await book(
      context.patient,
      appointment(carlos, slot('2026-12-03', '11:00'), { doctorId: UNKNOWN_ID }),
    );

    expect(booked.status).toBe(201);
    expect(unknown.status).toBe(404);
    expect(unknown.body).toEqual({ message: 'Médico não encontrado.', code: 'NOT_FOUND' });
  });

  it('answers 422 SELF_BOOKING when the doctor books with himself', async () => {
    const doctor = await login(context.app, { email: EXAMPLE_DOCTOR.email, password: EXAMPLE_DOCTOR.password }).expect(
      200,
    );

    const response = await book(
      (doctor.body as { token: string }).token,
      appointment(exampleDoctor, slot('2026-12-03', '11:00')),
    );

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({ code: 'SELF_BOOKING', fields: { doctorId: anyText } });
  });

  it('rejects invalid bodies with 400', async () => {
    const valid = appointment(carlos, slot('2026-12-04', '11:00'));
    const invalid = [
      {},
      { ...valid, doctorId: 'abc' },
      { ...valid, specialtyId: undefined },
      { ...valid, visitType: 'emergency' },
      { ...valid, startsAt: '2026-12-04 11:00' },
      { ...valid, notes: 'a'.repeat(501) },
      { ...valid, notes: 'linha\u0000nula' },
      { ...valid, notes: 'alerta\u0007' },
      { ...valid, extra: true },
    ];

    for (const body of invalid) {
      const response = await book(context.patient, body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(response.body).toMatchObject({ code: 'VALIDATION_ERROR' });
    }
  });
});

describe('GET /api/appointments/:id', () => {
  it('shows the appointment to its patient and its doctor only', async () => {
    const created = (
      await book(
        context.patient,
        appointment(exampleDoctor, slot('2026-12-07', '11:00'), { notes: 'Retorno anual.' }),
      ).expect(201)
    ).body as Appointment;
    const doctorLogin = await login(context.app, { email: EXAMPLE_DOCTOR.email, password: EXAMPLE_DOCTOR.password });
    const doctor = (doctorLogin.body as { token: string }).token;

    const asPatient = await show(context.patient, created.id);
    const asDoctor = await show(doctor, created.id);
    const asStranger = await show(context.examplePatient, created.id);

    expect(asPatient.status).toBe(200);
    expect(asPatient.headers['cache-control']).toBe('no-store');
    expect(asPatient.body).toEqual(created);
    expect(asDoctor.status).toBe(200);
    expect(asDoctor.body).toMatchObject({
      id: created.id,
      notes: 'Retorno anual.',
      patient: { fullName: 'Ana Maria Silva' },
    });
    expect(asDoctor.body).toMatchObject({
      patientActions: null,
      doctorActions: { canConfirm: true, canCancel: true, canComplete: false, canNoShow: false },
    });
    expect(asStranger.status).toBe(404);
    expect(asStranger.body).toEqual({ message: 'Consulta não encontrada.', code: 'NOT_FOUND' });
    expect((await show(context.patient, UNKNOWN_ID)).status).toBe(404);
    expect((await show(context.patient, 'abc')).status).toBe(400);
  });

  it('reports a pending request whose time has come as expired', async () => {
    const patient = await signUp(context.app, 'expira@email.com');
    const created = (await book(patient, appointment(carlos, slot('2026-12-08', '11:00'))).expect(201))
      .body as Appointment;

    context.clock.advance(19 * 24 * HOUR);
    try {
      const later = (await login(context.app, { email: 'expira@email.com' }).expect(200)).body as { token: string };
      expect((await show(later.token, created.id)).body).toMatchObject({ status: 'expired' });
    } finally {
      context.clock.advance(-19 * 24 * HOUR);
    }
  });
});

describe('doctors with several specialties', () => {
  it('finds and books a doctor by any specialty, keeps it on the booking and protects it while booked', async () => {
    const created = await context.db.execute<{ id: string }>(
      sql`insert into specialties (name, council) values ('Medicina do Esporte', 'CRM') returning id`,
    );
    const sports = created.rows[0]?.id ?? '';
    await context.db.execute(sql`
      insert into doctor_specialties (doctor_id, specialty_id, council, position, rqe)
      values (${carlos.id}, ${sports}, 'CRM', 1, '4521')
    `);

    const listed = await request(context.app)
      .get('/api/doctors')
      .query({ specialtyId: sports })
      .set(as(context.patient))
      .expect(200);
    const booked = await book(context.patient, appointment(carlos, slot('2026-12-02', '11:00'), { specialtyId: sports }));
    const removal = await request(context.app)
      .patch(`/api/admin/users/${carlos.id}/doctor-profile`)
      .set(as(admin))
      .send({ specialties: [{ specialtyId: carlos.specialty.id }] });

    expect((listed.body as { items: Doctor[] }).items).toEqual([
      expect.objectContaining({
        fullName: 'Dr. Carlos Mendes',
        specialty: { id: carlos.specialty.id, name: 'Cardiologia', council: 'CRM' },
        specialties: [
          { id: carlos.specialty.id, name: 'Cardiologia', council: 'CRM', rqe: null },
          { id: sports, name: 'Medicina do Esporte', council: 'CRM', rqe: '4521' },
        ],
      }),
    ]);
    expect(booked.status).toBe(201);
    expect((booked.body as Appointment).specialty).toMatchObject({ id: sports, name: 'Medicina do Esporte' });
    expect(removal.status).toBe(409);
    expect(removal.body).toMatchObject({ code: 'SPECIALTY_HAS_FUTURE_APPOINTMENTS' });
  });
});

describe('unavailable doctors', () => {
  it('answers 404 for an inactive specialty, an inactive unit or a deactivated doctor', async () => {
    const rafael = await doctorNamed(context, 'Dr. Rafael Costa');
    const beatriz = await doctorNamed(context, 'Dra. Beatriz Lima');
    await context.db.execute(sql`update specialties set is_active = false where id = ${rafael.specialty.id}`);
    await context.db.execute(sql`update users set deactivated_at = now() where id = ${beatriz.id}`);
    await context.db.execute(sql`update units set is_active = false where id = ${ana.unit.id}`);

    for (const doctor of [rafael, beatriz, ana]) {
      const response = await book(context.patient, appointment(doctor, slot('2026-12-09', '11:00')));
      expect(response.status, doctor.fullName).toBe(404);
      expect(response.body).toMatchObject({ code: 'NOT_FOUND' });
    }
  });
});

describe('patient booking and cancelling loop', () => {
  it('stops one patient from notifying a doctor over and over, without touching other patients', async () => {
    const patient = await signUp(context.app, 'repete@email.com');
    const bystander = await signUp(context.app, 'vizinha@email.com');
    const created = (await book(patient, appointment(carlos, slot('2026-11-27', '11:00'))).expect(201)).body as Appointment;
    const cancel = (token: string) =>
      request(context.app)
        .post(`/api/appointments/${created.id}/cancel`)
        .set(as(token))
        .send({ startsAt: created.startsAt });

    const statuses: number[] = [];
    for (let attempt = 0; attempt < 30; attempt += 1) statuses.push((await cancel(patient)).status);

    expect(statuses.slice(0, 29)).not.toContain(429);
    expect(statuses[29]).toBe(429);
    expect((await book(patient, appointment(carlos, slot('2026-11-27', '11:30')))).status).toBe(429);
    await book(bystander, appointment(carlos, slot('2026-11-27', '12:00'))).expect(201);
  });
});
