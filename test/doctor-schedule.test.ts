import { sql } from 'drizzle-orm';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { systemClock } from '@/lib/clock.js';
import { WEEKDAYS, WORKDAYS } from '@/lib/week.js';
import type { FreeTextTranslator } from '@/modules/content-translations/content-translations.free-text.js';
import { DoctorScheduleRepository } from '@/modules/doctor-schedule/doctor-schedule.repository.js';
import { DEFAULT_SCHEDULE, DoctorScheduleService } from '@/modules/doctor-schedule/doctor-schedule.service.js';
import { EXAMPLE_DOCTOR } from '@/modules/seed/seed.data.js';
import { withPrimarySpecialty } from './support/doctors.js';
import { insertAppointment } from './support/report-bookings.js';
import { as, buildUsersApp, createPatient, login, registerAndLogin, registerAndVerify, START } from './support/users.js';

type Context = Awaited<ReturnType<typeof buildUsersApp>>;
type Range = { startMin: number; endMin: number };

const PATH = '/api/doctor/schedule';
const MORNING = { startMin: 480, endMin: 720 };
const AFTERNOON = { startMin: 780, endMin: 1020 };
const SPECIALTY_DURATION = { appointmentDurationMin: 30, specialtyDurationMin: 30, isSpecialtyDefault: true };

function week(ranges: Partial<Record<number, Range[]>>, inactive: number[] = []) {
  return {
    days: WEEKDAYS.map((weekday) => ({
      weekday,
      isActive: Boolean(ranges[weekday]?.length) && !inactive.includes(weekday),
      ranges: ranges[weekday] ?? [],
    })),
  };
}

async function withDoctor(): Promise<Context & { token: string; doctorId: string }> {
  const context = await buildUsersApp();
  await context.modules.seed.service.seed();
  await registerAndLogin(context.app);
  await context.db.execute(
    withPrimarySpecialty(sql`
      insert into doctor_profiles (user_id, specialty_id, council, unit_id, registry_number, registry_uf)
      select u.id, s.id, s.council, un.id, '12345', 'SP' from users u, specialties s, units un
      where u.email = 'ana.silva@email.com' and s.name = 'Clínica Geral' and un.name = 'Unidade Central'
    `),
  );
  await context.db.execute(sql`
    insert into user_roles (user_id, role, granted_at) select id, 'doctor', now() from users
    where email = 'ana.silva@email.com'
  `);
  const body = (await login(context.app).expect(200)).body as { token: string; user: { id: string } };
  return { ...context, token: body.token, doctorId: body.user.id };
}

const save = (context: { app: Context['app']; token: string }, body: object) =>
  request(context.app).put(PATH).set(as(context.token)).send(body);

const read = (context: { app: Context['app']; token: string }) => request(context.app).get(PATH).set(as(context.token));

async function exampleDoctorToken(context: Context) {
  const { email, password } = EXAMPLE_DOCTOR;
  const response = await login(context.app, { email, password }).expect(200);
  return (response.body as { token: string }).token;
}

describe('access', () => {
  it('serves the schedule only to doctors', async () => {
    const context = await withDoctor();
    await registerAndVerify(context.app, { fullName: 'Paulo Souza', email: 'paulo@email.com' });
    const patient = ((await login(context.app, { email: 'paulo@email.com' })).body as { token: string }).token;

    expect((await request(context.app).get(PATH)).status).toBe(401);
    expect((await request(context.app).put(PATH).send(week({}))).status).toBe(401);
    expect((await request(context.app).get(PATH).set(as(patient))).status).toBe(403);
    expect((await request(context.app).put(PATH).set(as(patient)).send(week({}))).status).toBe(403);
    expect((await read(context)).status).toBe(200);
  });

  it('lets the example doctor read the default schedule and save a new one', async () => {
    const context = await buildUsersApp();
    await context.modules.seed.service.seed();
    const token = await exampleDoctorToken(context);

    const schedule = await read({ app: context.app, token });
    const attempt = await save({ app: context.app, token }, week({ 1: [MORNING] }));

    expect(schedule.status).toBe(200);
    expect((schedule.body as { days: unknown }).days).toEqual(DEFAULT_SCHEDULE);
    expect(attempt.status).toBe(200);
    const saved = await read({ app: context.app, token });
    expect((saved.body as { days: { ranges: unknown[] }[] }).days[1]?.ranges).toHaveLength(1);
  });

  it('answers 404 to a doctor without a doctor profile', async () => {
    const context = await buildUsersApp();
    await registerAndLogin(context.app);
    await context.db.execute(
      sql`insert into user_roles (user_id, role, granted_at) select id, 'doctor', now() from users`,
    );
    const token = ((await login(context.app)).body as { token: string }).token;

    const response = await read({ app: context.app, token });

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('GET /api/doctor/schedule', () => {
  it('starts with every day inactive, the unit hours and the specialty duration', async () => {
    const context = await withDoctor();

    const response = await read(context).expect(200);

    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toEqual({
      ...week({}),
      unitHours: [
        ...WORKDAYS.map((weekday) => ({ weekday, openMin: 420, closeMin: 1140 })),
        { weekday: 6, openMin: 480, closeMin: 720 },
      ],
      ...SPECIALTY_DURATION,
    });
  });
});

describe('appointment duration', () => {
  const durationOf = (body: unknown) => {
    const { appointmentDurationMin, specialtyDurationMin, isSpecialtyDefault } = body as typeof SPECIALTY_DURATION;
    return { appointmentDurationMin, specialtyDurationMin, isSpecialtyDefault };
  };

  it('saves a duration of its own, keeps it when the field is left out and resets it with null', async () => {
    const context = await withDoctor();
    const own = { appointmentDurationMin: 45, specialtyDurationMin: 30, isSpecialtyDefault: false };

    const saved = await save(context, { ...week({ 1: [MORNING] }), appointmentDurationMin: 45 }).expect(200);
    const kept = await save(context, week({ 1: [AFTERNOON] })).expect(200);
    const afterKeep = await read(context).expect(200);
    const reset = await save(context, { ...week({ 1: [AFTERNOON] }), appointmentDurationMin: null }).expect(200);

    expect(durationOf(saved.body)).toEqual(own);
    expect(durationOf(kept.body)).toEqual(own);
    expect(durationOf(afterKeep.body)).toEqual(own);
    expect(durationOf(reset.body)).toEqual(SPECIALTY_DURATION);
    expect(durationOf((await read(context)).body)).toEqual(SPECIALTY_DURATION);
  });

  it('follows the specialty when it has no duration of its own', async () => {
    const context = await withDoctor();
    await context.db.execute(sql`update specialties set appointment_duration_min = 50 where name = 'Clínica Geral'`);

    const response = await read(context).expect(200);

    expect(durationOf(response.body)).toEqual({
      appointmentDurationMin: 50,
      specialtyDurationMin: 50,
      isSpecialtyDefault: true,
    });
  });

  it('records the chosen duration in the audit log', async () => {
    const context = await withDoctor();

    await save(context, { ...week({ 1: [MORNING] }), appointmentDurationMin: 20 }).expect(200);
    await save(context, { ...week({ 1: [MORNING] }), appointmentDurationMin: null }).expect(200);

    const audit = await context.db.execute<{ duration: number | null }>(sql`
      select (metadata ->> 'appointmentDurationMin')::int as duration from audit_logs
      where action = 'doctor_schedule.saved' order by created_at, id
    `);
    expect(audit.rows).toEqual([{ duration: 20 }, { duration: null }]);
  });

  it.each([25, 0, 90, '30', 30.5])('rejects the duration %s with 400 and keeps the current one', async (duration) => {
    const context = await withDoctor();

    const response = await save(context, { ...week({ 1: [MORNING] }), appointmentDurationMin: duration });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      code: 'VALIDATION_ERROR',
      fields: { appointmentDurationMin: 'Escolha 15, 20, 30, 45 ou 60 minutos.' },
    });
    expect(durationOf((await read(context)).body)).toEqual(SPECIALTY_DURATION);
  });

  it('refuses a duration outside the allowed list in the database too', async () => {
    const context = await withDoctor();

    await expect(
      context.db.execute(sql`update doctor_profiles set appointment_duration_min = 25 where user_id = ${context.doctorId}`),
    ).rejects.toMatchObject({ cause: { constraint: 'doctor_profiles_appointment_duration_min_check' } });
  });
});

describe('PUT /api/doctor/schedule', () => {
  it('replaces the whole week, sorting days and ranges, and keeps ranges of inactive days', async () => {
    const context = await withDoctor();
    await save(context, week({ 1: [MORNING], 2: [MORNING], 3: [MORNING] })).expect(200);
    const body = week({ 1: [AFTERNOON, MORNING], 6: [{ startMin: 480, endMin: 600 }] }, [6]);
    body.days.reverse();

    const response = await save(context, body).expect(200);

    const expected = week({ 1: [MORNING, AFTERNOON], 6: [{ startMin: 480, endMin: 600 }] }, [6]).days;
    expect(response.body).toMatchObject({ days: expected, warnings: [] });
    expect((await read(context)).body).toMatchObject({ days: expected });
  });

  it('warns about active future appointments left outside the new ranges without cancelling them', async () => {
    const context = await withDoctor();
    const patient = 'paciente.agenda@email.com';
    await createPatient(context, patient);
    await save(context, week({ 1: [MORNING], 2: [MORNING], 3: [MORNING] })).expect(200);
    const book = async (startsAt: string, status: string) => {
      const result = await insertAppointment(context.db, startsAt, status, {
        doctor: 'Ana Maria Silva',
        email: patient,
        ...(status === 'cancelled' && { role: 'patient' as const }),
      });
      return (result as { rows: { id: string }[] }).rows[0]?.id;
    };
    await book('2026-11-23T13:00:00Z', 'confirmed');
    const overflowing = await book('2026-11-23T14:45:00Z', 'pending');
    const otherDay = await book('2026-11-24T13:00:00Z', 'confirmed');
    const evening = await book('2026-11-24T21:00:00Z', 'pending');
    await book('2026-11-25T13:00:00Z', 'cancelled');
    await book('2026-11-19T13:00:00Z', 'confirmed');

    const response = await save(context, week({ 1: [MORNING] })).expect(200);

    expect((response.body as { warnings: unknown[] }).warnings).toEqual([
      { appointmentId: overflowing, startsAt: '2026-11-23T14:45:00.000Z' },
      { appointmentId: otherDay, startsAt: '2026-11-24T13:00:00.000Z' },
      { appointmentId: evening, startsAt: '2026-11-24T21:00:00.000Z' },
    ]);
    const statuses = await context.db.execute<{ status: string }>(
      sql`select status from bookings where id in (${overflowing}, ${otherDay}, ${evening}) order by starts_at`,
    );
    expect(statuses.rows.map((row) => row.status)).toEqual(['pending', 'confirmed', 'pending']);
  });

  it('accepts ranges that touch and records who changed the schedule', async () => {
    const context = await withDoctor();

    await save(context, week({ 1: [MORNING, { startMin: 720, endMin: 780 }] })).expect(200);

    const audit = await context.db.execute<{ action: string; actor_id: string }>(
      sql`select action, actor_id from audit_logs where action = 'doctor_schedule.saved'`,
    );
    expect(audit.rows).toEqual([{ action: 'doctor_schedule.saved', actor_id: context.doctorId }]);
  });

  it('refuses overlapping ranges with 422 OVERLAP and points at the range', async () => {
    const context = await withDoctor();

    const response = await save(context, week({ 2: [MORNING, { startMin: 700, endMin: 800 }] }));

    expect(response.status).toBe(422);
    expect(response.body).toEqual({
      code: 'OVERLAP',
      message: 'Esta faixa se sobrepõe a outra do mesmo dia.',
      fields: { 'days.2.ranges.1': 'Esta faixa se sobrepõe a outra do mesmo dia.' },
    });
  });

  it('flags every range that overlaps an earlier one, not only the next', async () => {
    const context = await withDoctor();

    const response = await save(
      context,
      week({
        1: [
          { startMin: 0, endMin: 600 },
          { startMin: 100, endMin: 200 },
          { startMin: 300, endMin: 400 },
        ],
      }),
    );

    expect(response.status).toBe(422);
    expect(Object.keys((response.body as { fields: object }).fields)).toEqual(['days.1.ranges.1', 'days.1.ranges.2']);
  });

  it.each([
    ['before the unit opens', 1, { startMin: 360, endMin: 600 }],
    ['after the unit closes', 5, { startMin: 1080, endMin: 1200 }],
    ['on a day the unit is closed', 0, MORNING],
  ])('refuses a range %s with 422 OUTSIDE_UNIT_HOURS', async (_case, weekday, range) => {
    const context = await withDoctor();

    const response = await save(context, week({ [weekday]: [range] }));

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({
      code: 'OUTSIDE_UNIT_HOURS',
      fields: { [`days.${weekday}.ranges.0`]: 'Esta faixa fica fora do horário da unidade.' },
    });
  });

  it('keeps the previous schedule when a save is refused', async () => {
    const context = await withDoctor();
    await save(context, week({ 1: [MORNING] })).expect(200);

    await save(context, week({ 1: [AFTERNOON], 0: [MORNING] })).expect(422);

    expect((await read(context)).body).toMatchObject(week({ 1: [MORNING] }));
  });

  it.each([
    ['a range past midnight', week({ 1: [{ startMin: 1200, endMin: 1441 }] })],
    ['a range that ends before it starts', week({ 1: [{ startMin: 600, endMin: 600 }] })],
    ['a negative start', week({ 1: [{ startMin: -10, endMin: 600 }] })],
    ['minutes that are not multiples of 5', week({ 1: [{ startMin: 481, endMin: 600 }] })],
    ['non-integer minutes', week({ 1: [{ startMin: 480.5, endMin: 600 }] })],
    ['a weekday past Saturday', { days: [...week({}).days.slice(1), { weekday: 7, isActive: false, ranges: [] }] }],
    ['an unknown key at the root', { ...week({}), note: 'x' }],
    ['an unknown key in a day', { days: week({}).days.map((day) => ({ ...day, note: 'x' })) }],
    ['an unknown key in a range', week({ 1: [{ ...MORNING, note: 'x' } as Range] })],
    ['six days', { days: week({}).days.slice(1) }],
    ['a repeated day', { days: [...week({}).days.slice(1), { weekday: 1, isActive: false, ranges: [] }] }],
    [
      'too many ranges in a day',
      week({ 1: Array.from({ length: 13 }, (_, i) => ({ startMin: i * 60, endMin: i * 60 + 30 })) }),
    ],
  ])('rejects %s with 400', async (_case, body) => {
    const context = await withDoctor();

    const response = await save(context, body);

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_ERROR' });
  });
});

describe('atomic replace', () => {
  it('rolls back the whole save when the database refuses overlapping ranges', async () => {
    const context = await withDoctor();
    await save(context, week({ 1: [MORNING] })).expect(200);
    const repository = new DoctorScheduleRepository(context.db);

    await expect(
      repository.replace({
        doctorId: context.doctorId,
        days: week({ 2: [MORNING, { startMin: 600, endMin: 900 }] }).days,
        actor: { actorId: context.doctorId, ip: null },
        now: START,
        check: () => undefined,
      }),
    ).rejects.toThrow();

    expect((await read(context)).body).toMatchObject(week({ 1: [MORNING] }));
  });

  it('turns the exclusion constraint into 422 OVERLAP', async () => {
    const violation = Object.assign(new Error('conflicting key value'), {
      code: '23P01',
      constraint: 'doctor_schedule_ranges_no_overlap_excl',
    });
    const repository = { replace: () => Promise.reject(violation) } as unknown as DoctorScheduleRepository;
    const service = new DoctorScheduleService(repository, {} as FreeTextTranslator, systemClock);

    await expect(service.save('id', week({}), { actorId: 'id', ip: null })).rejects.toMatchObject({
      status: 422,
      code: 'OVERLAP',
    });
  });
});

describe('default schedule', () => {
  const totals = async (context: Context) => {
    const rows = await context.db.execute<{ days: number; ranges: number }>(sql`
      select (select count(*)::int from doctor_schedule_days) as days,
             (select count(*)::int from doctor_schedule_ranges) as ranges
    `);
    return rows.rows[0];
  };

  it('gives the example and sample doctors Mon–Fri 08:00–12:00 and 13:00–17:00 once', async () => {
    const context = await buildUsersApp();

    await context.modules.seed.service.seed();
    await context.modules.seed.service.seed();

    expect(await totals(context)).toEqual({ days: 35, ranges: 50 });
  });

  it('never overwrites a schedule the doctor changed', async () => {
    const context = await buildUsersApp();
    await context.modules.seed.service.seed();
    await context.db.execute(sql`delete from doctor_schedule_ranges where weekday = 1`);
    await context.db.execute(sql`update doctor_schedule_days set is_active = false where weekday = 1`);

    await context.modules.seed.service.seed();
    await context.modules.seed.service.seed();

    expect(await totals(context)).toEqual({ days: 35, ranges: 40 });
  });
});
