import { sql } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { agendaHelpers, ids, NO_ACTIONS, type AgendaPage, type Item } from './support/agenda.js';
import { slot } from './support/bookings.js';
import { createDoctor, setupClinic, type Clinic, type Doctor } from './support/doctors.js';
import { as, HOUR, login, signUp, START } from './support/users.js';

const MINUTE = HOUR / 60;
const DOCTOR_EMAIL = 'chegada.medico@email.com';
const VISIT_CHANGED = 'Esta consulta mudou ou o atendimento já avançou. Atualize a página.';
const ARRIVAL_NOT_OPEN = 'A chegada só pode ser registrada no dia da consulta, a partir de 1 hora antes do início.';

let context: Clinic;

beforeAll(async () => {
  context = await setupClinic();
}, 60_000);

const { book, confirm, moveTo, record, list } = agendaHelpers(() => context);

const step = (token: string, action: string, id: string, startsAt: string) =>
  request(context.app).post(`/api/appointments/${id}/${action}`).set(as(token)).send({ startsAt });

const WEEKDAYS = ['01', '02', '03', '04', '07', '08', '09', '10', '11', '14', '15'];

const conflict = (code: string, message: string) => ({ message, code, fields: { _root: message } });

describe('visit progress: arrival, start and undo', () => {
  let doctor: string;
  let owner: Doctor;
  let patient: string;
  let other: string;
  let free = 0;

  beforeAll(async () => {
    const created = await createDoctor(context, DOCTOR_EMAIL, 'Dra. Chegada Teste', '700101');
    doctor = created.token;
    owner = created.doctor;
    patient = await signUp(context.app, 'chegada.paciente@email.com');
    other = (await createDoctor(context, 'chegada.outro@email.com', 'Dr. Chegada Outro', '700102')).token;
  });

  const confirmedAt = async (at: string): Promise<Item> => {
    const day = WEEKDAYS[free] ?? '';
    free += 1;
    const booked = await book(patient, owner, slot(`2026-12-${day}`, '13:00'));
    await confirm(doctor, booked.id, { startsAt: booked.startsAt }).expect(200);
    await moveTo(booked.id, at);
    return { ...booked, startsAt: at };
  };

  const eventsOf = async (id: string) =>
    (
      await context.db.execute<{ event_type: string; from_status: string; to_status: string }>(
        sql`select event_type, from_status, to_status from booking_events where booking_id = ${id} order by created_at, id`,
      )
    ).rows;

  const auditsOf = async (id: string) =>
    (
      await context.db.execute<{ action: string; metadata: Record<string, unknown> }>(
        sql`select action, metadata from audit_logs where entity_type = 'appointment' and entity_id = ${id} order by created_at, id`,
      )
    ).rows;

  it('records the arrival, blocks the patient from cancelling and lets a started visit finish early', async () => {
    const visit = await confirmedAt('2026-11-20T12:30:00.000Z');

    const arrived = await step(doctor, 'arrival', visit.id, visit.startsAt);

    expect(arrived.status).toBe(200);
    expect(arrived.headers['cache-control']).toBe('no-store');
    expect(arrived.body).toMatchObject({
      status: 'confirmed',
      arrivedAt: START.toISOString(),
      startedAt: null,
      doctorActions: { ...NO_ACTIONS, canUndoArrival: true, canStart: true },
    });
    const seen = await request(context.app).get(`/api/appointments/${visit.id}`).set(as(patient)).expect(200);
    expect(seen.body).toMatchObject({
      arrivedAt: START.toISOString(),
      patientActions: { canCancel: false, cancelBlockedReason: 'started', canReschedule: false },
    });
    const cancelled = await request(context.app)
      .post(`/api/appointments/${visit.id}/cancel`)
      .set(as(patient))
      .send({ startsAt: visit.startsAt });
    expect(cancelled.status).toBe(409);

    const started = await step(doctor, 'start', visit.id, visit.startsAt);
    expect(started.body).toMatchObject({
      startedAt: START.toISOString(),
      doctorActions: { ...NO_ACTIONS, canComplete: true },
    });
    expect((await step(doctor, 'arrival/undo', visit.id, visit.startsAt)).body).toEqual(
      conflict('INVALID_STATE', VISIT_CHANGED),
    );
    expect((await record(doctor, 'no-show', visit.id, { startsAt: visit.startsAt })).body).toMatchObject({
      code: 'PATIENT_ARRIVED',
    });

    const completed = await record(doctor, 'complete', visit.id, { startsAt: visit.startsAt });

    expect(completed.status).toBe(200);
    expect(completed.body).toMatchObject({ status: 'completed', arrivedAt: START.toISOString() });
    expect((await eventsOf(visit.id)).map((event) => event.event_type)).toEqual([
      'created',
      'confirmed',
      'arrived',
      'started',
      'completed',
    ]);
    expect((await eventsOf(visit.id)).filter((event) => event.event_type === 'arrived')).toEqual([
      { event_type: 'arrived', from_status: 'confirmed', to_status: 'confirmed' },
    ]);
    expect((await auditsOf(visit.id)).map((entry) => entry.action)).toEqual([
      'appointment.arrived',
      'appointment.started',
    ]);
    expect((await auditsOf(visit.id))[0]?.metadata).toEqual({});
  });

  it('opens the arrival exactly 60 minutes before the start and refuses it any earlier', async () => {
    const onTime = await confirmedAt('2026-11-20T13:00:00.000Z');
    const early = await confirmedAt('2026-11-20T13:31:00.000Z');

    expect((await step(doctor, 'arrival', onTime.id, onTime.startsAt)).status).toBe(200);
    const refused = await step(doctor, 'arrival', early.id, early.startsAt);

    expect(refused.status).toBe(409);
    expect(refused.body).toEqual(conflict('ARRIVAL_NOT_OPEN', ARRIVAL_NOT_OPEN));
    expect((await eventsOf(early.id)).map((event) => event.event_type)).toEqual(['created', 'confirmed']);
  });

  it('accepts a late arrival on the visit day, refuses the no-show until it is undone and audits the undo', async () => {
    const visit = await confirmedAt('2026-11-20T11:00:00.000Z');
    await step(doctor, 'arrival', visit.id, visit.startsAt).expect(200);

    const noShow = await record(doctor, 'no-show', visit.id, { startsAt: visit.startsAt });
    expect(noShow.status).toBe(409);
    expect(noShow.body).toMatchObject({ code: 'PATIENT_ARRIVED' });

    const undone = await step(doctor, 'arrival/undo', visit.id, visit.startsAt);
    expect(undone.body).toMatchObject({
      arrivedAt: null,
      doctorActions: { canComplete: true, canNoShow: true, canMarkArrival: true, canUndoArrival: false },
    });
    expect((await record(doctor, 'no-show', visit.id, { startsAt: visit.startsAt })).body).toMatchObject({
      status: 'no_show',
      arrivedAt: null,
    });
    expect((await auditsOf(visit.id)).map((entry) => entry.action)).toEqual([
      'appointment.arrived',
      'appointment.arrival_undone',
    ]);
  });

  it('lets only one of two simultaneous arrivals win, and only one of start or undo', async () => {
    const visit = await confirmedAt('2026-11-20T10:00:00.000Z');

    const arrivals = await Promise.all([1, 2].map(() => step(doctor, 'arrival', visit.id, visit.startsAt)));
    expect(arrivals.map((response) => response.status).sort()).toEqual([200, 409]);

    const [started, undone] = await Promise.all([
      step(doctor, 'start', visit.id, visit.startsAt),
      step(doctor, 'arrival/undo', visit.id, visit.startsAt),
    ]);
    expect([started?.status, undone?.status].sort()).toEqual([200, 409]);
    const progress = (await eventsOf(visit.id)).map((event) => event.event_type).slice(2);
    expect([['arrived', 'started'], ['arrived', 'arrival_undone']]).toContainEqual(progress);
  });

  it('refuses steps out of order, on other days, on stale screens and for anyone but the attending doctor', async () => {
    const yesterday = await confirmedAt('2026-11-19T13:00:00.000Z');
    const requested = await book(patient, owner, slot('2026-12-16', '13:00'));

    expect((await step(doctor, 'arrival', yesterday.id, yesterday.startsAt)).body).toMatchObject({
      code: 'ARRIVAL_NOT_OPEN',
    });
    for (const action of ['start', 'arrival/undo']) {
      expect((await step(doctor, action, yesterday.id, yesterday.startsAt)).body, action).toEqual(
        conflict('INVALID_STATE', VISIT_CHANGED),
      );
    }
    expect((await step(doctor, 'arrival', requested.id, requested.startsAt)).status).toBe(409);
    expect((await step(doctor, 'arrival', yesterday.id, '2026-11-19T13:30:00.000Z')).status).toBe(409);
    expect((await step(other, 'arrival', yesterday.id, yesterday.startsAt)).status).toBe(404);
    expect((await step(patient, 'arrival', yesterday.id, yesterday.startsAt)).status).toBe(403);
    expect(
      (await request(context.app).post(`/api/appointments/${yesterday.id}/start`).send({})).status,
    ).toBe(401);
  });

  it('opens the visit records of the patient to the doctor once the visit starts, even before its time', async () => {
    const sharedPatient = await signUp(context.app, 'chegada.compartilhado@email.com');
    const newcomer = await createDoctor(context, 'chegada.novo@email.com', 'Dra. Chegada Nova', '700103');
    const confirmedFor = async (doctor: { token: string; doctor: Doctor }, day: string, at: string) => {
      const booked = await book(sharedPatient, doctor.doctor, slot(day, '13:00'));
      await confirm(doctor.token, booked.id, { startsAt: booked.startsAt }).expect(200);
      await moveTo(booked.id, at);
      return booked.id;
    };
    const earlier = await confirmedFor({ token: doctor, doctor: owner }, '2026-12-17', '2026-11-18T15:00:00.000Z');
    const own = await confirmedFor(newcomer, '2026-12-17', '2026-11-20T12:50:00.000Z');
    const readEarlier = (token: string) =>
      request(context.app).get(`/api/appointments/${earlier}/record`).set(as(token));

    expect((await readEarlier(newcomer.token)).status).toBe(404);
    await step(newcomer.token, 'arrival', own, '2026-11-20T12:50:00.000Z').expect(200);
    expect((await readEarlier(newcomer.token)).status).toBe(404);
    await step(newcomer.token, 'start', own, '2026-11-20T12:50:00.000Z').expect(200);

    expect((await readEarlier(newcomer.token)).status).toBe(200);
    expect((await readEarlier(other)).status).toBe(404);
  });

  it('keeps a passed confirmed visit as a pending record that is never a visit and cannot be rated', async () => {
    const visit = await confirmedAt('2026-11-18T13:00:00.000Z');

    const awaiting = (await list(doctor, { tab: 'awaiting' }).expect(200)).body as AgendaPage;
    const insights = await request(context.app).get('/api/doctor/insights').query({ days: '7' }).set(as(doctor));
    const seen = await request(context.app).get(`/api/appointments/${visit.id}`).set(as(patient)).expect(200);
    const rating = await request(context.app)
      .post(`/api/patient/bookings/${visit.id}/rating`)
      .set(as(patient))
      .send({ score: 5, tags: [] });

    expect(ids(awaiting.items)).toContain(visit.id);
    expect(insights.status).toBe(200);
    expect(insights.body).toMatchObject({ current: { awaitingRecord: 3, completed: 0 } });
    expect(seen.body).toMatchObject({ status: 'confirmed', canRate: false, rateUntil: null });
    expect(rating.status).toBe(409);
    expect(rating.body).toMatchObject({ code: 'NOT_COMPLETED' });
  });

  it('follows the São Paulo civil day around midnight', async () => {
    const afterMidnight = await confirmedAt('2026-11-21T03:30:00.000Z');
    context.clock.advance(Date.parse('2026-11-21T02:45:00.000Z') - START.getTime());
    const late = ((await login(context.app, { email: DOCTOR_EMAIL }).expect(200)).body as { token: string }).token;

    expect((await step(late, 'arrival', afterMidnight.id, afterMidnight.startsAt)).body).toMatchObject({
      code: 'ARRIVAL_NOT_OPEN',
    });
    context.clock.advance(15 * MINUTE);
    expect((await step(late, 'arrival', afterMidnight.id, afterMidnight.startsAt)).body).toMatchObject({
      arrivedAt: '2026-11-21T03:00:00.000Z',
    });
  });
});
