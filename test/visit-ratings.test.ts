import { sql } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { EXAMPLE_DOCTOR } from '@/modules/seed/seed.data.js';
import { UNKNOWN_ID } from './support/agenda.js';
import { setupClinic, type Clinic } from './support/doctors.js';
import { insertAppointment, insertExam } from './support/report-bookings.js';
import { as, login, signUp } from './support/users.js';

interface Rated {
  id: string;
  status: string;
  rating: { score: number; tags: string[]; comment: string | null; createdAt: string } | null;
  canRate: boolean;
  rateUntil: string | null;
}

let context: Clinic;

beforeAll(async () => {
  context = await setupClinic();
}, 60_000);

async function patientNamed(email: string) {
  const token = await signUp(context.app, email);
  return { token, email };
}

async function appointment(email: string, startsAt: string, status = 'completed') {
  await insertAppointment(context.db, startsAt, status, { email, doctor: 'Dra. Ana Ferreira' });
  return idAt(email, startsAt);
}

async function idAt(email: string, startsAt: string) {
  const rows = await context.db.execute<{ id: string }>(sql`
    select b.id from bookings b join users u on u.id = b.patient_id
    where u.email = ${email} and b.starts_at = ${startsAt}::timestamptz
  `);
  return rows.rows[0]?.id ?? '';
}

const rate = (token: string, id: string, body: Record<string, unknown>) =>
  request(context.app).post(`/api/patient/bookings/${id}/rating`).set(as(token)).send(body);

const past = async (token: string) =>
  ((await request(context.app).get('/api/patient/bookings').query({ scope: 'past' }).set(as(token)).expect(200))
    .body as { items: Rated[] }).items;

const pending = async (token: string) =>
  ((await request(context.app).get('/api/patient/home').set(as(token)).expect(200)).body as { pendingRatings: Rated[] })
    .pendingRatings;

describe('POST /api/patient/bookings/:id/rating', () => {
  it('stores one immutable rating for a completed visit and shows it on the booking', async () => {
    const patient = await patientNamed('avalia@email.com');
    const id = await appointment(patient.email, '2026-11-18T13:00:00Z');

    const response = await rate(patient.token, id, {
      score: 4,
      tags: ['punctuality', 'clarity'],
      comment: '  Atendimento ótimo.  ',
    });

    expect(response.status).toBe(201);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toEqual({
      score: 4,
      tags: ['punctuality', 'clarity'],
      comment: 'Atendimento ótimo.',
      createdAt: '2026-11-20T12:00:00.000Z',
    });
    const [listed] = await past(patient.token);
    expect(listed).toMatchObject({ id, canRate: false, rateUntil: null, rating: response.body as object });
    expect(await pending(patient.token)).toEqual([]);
    await expect(context.db.execute(sql`update visit_ratings set score = 1 where booking_id = ${id}`)).rejects.toThrow();
  });

  it('lists up to three recent completed visits still open for rating, newest first', async () => {
    const patient = await patientNamed('pendentes@email.com');
    const old = await appointment(patient.email, '2026-10-10T13:00:00Z');
    const oldest = await appointment(patient.email, '2026-11-02T13:00:00Z');
    await insertExam(context.db, 'hemograma', 'EX-RATE01', '2026-11-12T12:00:00Z', 'completed', {
      email: patient.email,
    });
    const ids = [
      await appointment(patient.email, '2026-11-19T13:00:00Z'),
      await idAt(patient.email, '2026-11-12T12:00:00Z'),
      await appointment(patient.email, '2026-11-05T13:00:00Z'),
    ];
    await appointment(patient.email, '2026-11-17T13:00:00Z', 'no_show');
    await appointment(patient.email, '2026-11-25T13:00:00Z', 'confirmed');
    await insertExam(context.db, 'hemograma', 'EX-RATE02', '2026-11-16T12:00:00Z', 'cancelled', {
      role: 'patient',
      email: patient.email,
    });

    const items = await pending(patient.token);

    expect(items.map((item) => item.id)).toEqual(ids);
    expect(items[0]).toMatchObject({ canRate: true, rateUntil: '2026-12-19T13:30:00.000Z', rating: null });
    const listed = await past(patient.token);
    expect(listed.find((item) => item.id === oldest)?.canRate).toBe(true);
    expect(listed.find((item) => item.id === old)).toMatchObject({ canRate: false, rateUntil: null });
  });

  it('counts the window from the completion recorded in the booking history', async () => {
    const patient = await patientNamed('janela@email.com');
    const late = await appointment(patient.email, '2026-10-01T13:00:00Z');
    await context.db.execute(sql`
      insert into booking_events (booking_id, event_type, actor_type, to_status, created_at)
      values (${late}, 'completed', 'system', 'completed', '2026-11-10T12:00:00Z')
    `);
    const expired = await appointment(patient.email, '2026-10-02T13:00:00Z');

    expect((await rate(patient.token, late, { score: 5 })).status).toBe(201);
    const closed = await rate(patient.token, expired, { score: 5 });

    expect(closed.status).toBe(409);
    expect(closed.body).toMatchObject({ code: 'RATING_WINDOW_CLOSED', fields: { score: expect.any(String) as string } });
  });

  it('rates only own completed visits, once, even under concurrent submissions', async () => {
    const patient = await patientNamed('dono@email.com');
    const other = await patientNamed('outro@email.com');
    const id = await appointment(patient.email, '2026-11-14T13:00:00Z');
    const upcoming = await appointment(patient.email, '2026-11-26T13:00:00Z', 'confirmed');

    const stranger = await rate(other.token, id, { score: 1 });
    const unknown = await rate(patient.token, UNKNOWN_ID, { score: 1 });
    const notDone = await rate(patient.token, upcoming, { score: 1 });
    const [first, second] = await Promise.all([rate(patient.token, id, { score: 3 }), rate(patient.token, id, { score: 2 })]);

    expect(stranger.status).toBe(404);
    expect(stranger.body).toEqual({ message: 'Agendamento não encontrado.', code: 'NOT_FOUND' });
    expect(unknown.status).toBe(404);
    expect(notDone.status).toBe(409);
    expect(notDone.body).toMatchObject({ code: 'NOT_COMPLETED' });
    expect([first?.status, second?.status].sort()).toEqual([201, 409]);
    expect([first, second].find((response) => response?.status === 409)?.body).toMatchObject({ code: 'ALREADY_RATED' });
  });

  it('validates the score, the tags and the comment', async () => {
    const patient = await patientNamed('valida@email.com');
    const id = await appointment(patient.email, '2026-11-15T13:00:00Z');

    for (const body of [
      { score: 0 },
      { score: 6 },
      { score: 4.5 },
      { score: 4, tags: ['clarity', 'clarity'] },
      { score: 4, tags: ['price'] },
      { score: 4, comment: 'a'.repeat(501) },
      { score: 4, extra: true },
    ]) {
      const response = await rate(patient.token, id, body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(response.body).toMatchObject({ code: 'VALIDATION_ERROR' });
    }
    const blank = await rate(patient.token, id, { score: 4, comment: '   ' }).expect(201);
    expect(blank.body).toMatchObject({ comment: null, tags: [] });
  });

  it('carries the rating state in the appointment and exam details for the patient only', async () => {
    const patient = await patientNamed('detalhe@email.com');
    await insertAppointment(context.db, '2026-11-13T13:00:00Z', 'completed', {
      email: patient.email,
      doctor: EXAMPLE_DOCTOR.fullName,
    });
    const id = await idAt(patient.email, '2026-11-13T13:00:00Z');
    await insertExam(context.db, 'hemograma', 'EX-RATE03', '2026-11-11T12:00:00Z', 'completed', {
      email: patient.email,
    });
    const exam = await idAt(patient.email, '2026-11-11T12:00:00Z');
    await rate(patient.token, id, { score: 3, tags: ['facility'] }).expect(201);
    const doctor = await login(context.app, { email: EXAMPLE_DOCTOR.email, password: EXAMPLE_DOCTOR.password }).expect(200);

    const own = await request(context.app).get(`/api/appointments/${id}`).set(as(patient.token)).expect(200);
    const examDetail = await request(context.app).get(`/api/exam-bookings/${exam}`).set(as(patient.token)).expect(200);

    expect(own.body).toMatchObject({ canRate: false, rateUntil: null, rating: { score: 3, tags: ['facility'], comment: null } });
    expect(examDetail.body).toMatchObject({ canRate: true, rateUntil: '2026-12-11T12:20:00.000Z', rating: null });
    const seen = await request(context.app)
      .get(`/api/appointments/${id}`)
      .set(as((doctor.body as { token: string }).token))
      .expect(200);
    expect(seen.body).toMatchObject({ rating: null, canRate: false, rateUntil: null });
  });

  it('answers in English when asked', async () => {
    const patient = await patientNamed('english@email.com');
    const id = await appointment(patient.email, '2026-11-26T15:00:00Z', 'confirmed');

    const response = await rate(patient.token, id, { score: 5 }).set('Accept-Language', 'en');

    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({ message: 'You can only rate a completed visit.' });
  });
});
