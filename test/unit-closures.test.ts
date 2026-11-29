import { sql } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { EXAMPLE_MULTI } from '@/modules/seed/seed.data.js';
import { easterSunday, nationalHolidays } from '@/modules/unit-closures/unit-closures.holidays.js';
import { UNKNOWN_ID } from './support/agenda.js';
import { bookedBy, rescheduleOn, slot } from './support/bookings.js';
import { availability, createDoctor, setupClinic, type Availability, type Clinic, type Doctor } from './support/doctors.js';
import { offerOf, type Offer } from './support/exams.js';
import { as, createAdmin, createPatient, login } from './support/users.js';

const PATH = '/api/admin/unit-closures';
const MONDAY = '2026-11-23';
const TUESDAY = '2026-11-24';
const WEDNESDAY = '2026-11-25';
const THURSDAY = '2026-11-26';
const NEXT_MONDAY = '2026-11-30';

interface Closure {
  id: string;
  unit: { id: string; name: string } | null;
  startsOn: string;
  endsOn: string;
  kind: string;
  reason: string;
  createdAt: string;
  deletable: boolean;
}

interface Created {
  items: Closure[];
  cancelledBookings: number;
}

interface Booking {
  id: string;
  status: string;
  startsAt: string;
  cancellation: { byRole: string; reason: string | null } | null;
}

let context: Clinic;
let admin: string;
let doctor: Doctor;
let doctorToken: string;
let southExam: Offer;
let centralExam: Offer;
let counter = 0;

beforeAll(async () => {
  context = await setupClinic();
  admin = await createAdmin(context, 'admin.fechamentos@email.com');
  const created = await createDoctor(context, 'fechamento.medico@email.com', 'Dra. Fechamento Teste', '810001');
  doctor = created.doctor;
  doctorToken = created.token;
  centralExam = await offerOf(context, 'Unidade Central', 'hemograma');
  southExam = await offerOf(context, 'Unidade Sul', 'ultrassom');
}, 60_000);

const call = (method: 'get' | 'post' | 'delete', path: string, body?: object, token = admin) => {
  const pending = request(context.app)[method](path).set(as(token));
  return body ? pending.send(body) : pending;
};

const draft = (overrides: object = {}) => ({
  unitIds: [doctor.unit.id],
  startsOn: TUESDAY,
  endsOn: TUESDAY,
  kind: 'maintenance',
  reason: 'Reforma elétrica',
  ...overrides,
});

const close = async (overrides: object = {}) => (await call('post', PATH, draft(overrides)).expect(201)).body as Created;

const clear = () => context.db.execute(sql`delete from unit_closures`);

const bookAppointment = async (startsAt: string) => {
  counter += 1;
  return bookedBy<Booking>(context, `paciente.fechamento${counter}@email.com`, '/api/appointments', {
    doctorId: doctor.id,
    specialtyId: doctor.specialty.id,
    visitType: 'routine',
    startsAt,
  });
};

const bookExam = async (offer: Offer, startsAt: string) => {
  counter += 1;
  return bookedBy<Booking>(context, `paciente.exame.fechamento${counter}@email.com`, '/api/exam-bookings', {
    ...offer,
    startsAt,
  });
};

async function doctorSlots(date: string) {
  const response = await availability(context, context.patient, doctor.id, { from: date, to: date }).expect(200);
  return (response.body as Availability).days.find((day) => day.date === date)?.slots ?? [];
}

async function examSlots(offer: Offer, date: string) {
  const response = await request(context.app)
    .get('/api/exam-availability')
    .query({ ...offer, from: date, to: date })
    .set(as(context.patient))
    .expect(200);
  return (response.body as Availability).days.find((day) => day.date === date)?.slots ?? [];
}

const bookingRow = async (id: string) =>
  (
    await context.db.execute<{ status: string; cancelled_by_role: string | null; cancel_reason: string | null }>(
      sql`select status, cancelled_by_role, cancel_reason from bookings where id = ${id}`,
    )
  ).rows[0];

const auditCount = async (action: string) =>
  (
    await context.db.execute<{ total: number }>(
      sql`select count(*)::int as total from audit_logs where action = ${action}`,
    )
  ).rows[0]?.total ?? 0;

describe('national holidays', () => {
  it('computes Easter and the movable holidays from it', () => {
    expect(easterSunday(2026)).toBe('2026-04-05');
    expect(easterSunday(2027)).toBe('2027-03-28');
    const holidays = nationalHolidays(2027);
    expect(holidays).toHaveLength(13);
    expect(holidays.find((holiday) => holiday.key === 'carnival_monday')).toEqual({
      date: '2027-02-08',
      key: 'carnival_monday',
      optional: true,
    });
    expect(holidays.find((holiday) => holiday.key === 'good_friday')).toMatchObject({ date: '2027-03-26', optional: false });
    expect(holidays.find((holiday) => holiday.key === 'corpus_christi')).toMatchObject({ date: '2027-05-27', optional: true });
    expect(holidays.map((holiday) => holiday.date)).toEqual([...holidays.map((holiday) => holiday.date)].sort());
  });
});

describe('access', () => {
  it('answers 401 without a session and 403 to accounts without the admin profile', async () => {
    const patient = await createPatient(context, 'sem.admin.fechamento@email.com');
    expect((await request(context.app).get(PATH)).status).toBe(401);
    expect((await call('get', PATH, undefined, patient)).status).toBe(403);
    expect((await call('post', PATH, draft(), patient)).status).toBe(403);
    expect((await call('post', `${PATH}/impact`, { unitIds: null, startsOn: TUESDAY, endsOn: TUESDAY }, patient)).status).toBe(403);
    expect((await call('get', `${PATH}/holidays?year=2027`, undefined, patient)).status).toBe(403);
    expect((await call('delete', `${PATH}/${UNKNOWN_ID}`, undefined, patient)).status).toBe(403);
    expect((await call('get', '/api/doctor/closures', undefined, patient)).status).toBe(403);
  });
});

describe('validation', () => {
  it('rejects past starts, inverted or long periods, unknown units and repeated units', async () => {
    const past = await call('post', PATH, draft({ startsOn: '2026-11-19', endsOn: '2026-11-19' })).expect(422);
    expect(past.body).toMatchObject({ code: 'PAST_DATE' });
    expect((await call('post', PATH, draft({ endsOn: MONDAY })).expect(400)).body).toHaveProperty('fields.endsOn');
    expect((await call('post', PATH, draft({ endsOn: '2027-01-23' })).expect(400)).body).toHaveProperty('fields.endsOn');
    expect((await call('post', PATH, draft({ unitIds: [UNKNOWN_ID] })).expect(422)).body).toMatchObject({
      code: 'UNIT_NOT_FOUND',
    });
    await call('post', PATH, draft({ unitIds: [doctor.unit.id, doctor.unit.id] })).expect(400);
    await call('post', PATH, draft({ unitIds: [] })).expect(400);
    await call('post', PATH, draft({ reason: '   ' })).expect(400);
    expect((await call('post', PATH, draft({ startsOn: '2029-01-01', endsOn: '2029-01-01' })).expect(422)).body).toMatchObject({
      code: 'DATE_TOO_FAR',
    });
  });
});

describe('availability', () => {
  it('removes closed days from doctor and exam availability and rejects bookings into them', async () => {
    await clear();
    expect(await doctorSlots(TUESDAY)).not.toHaveLength(0);
    expect(await examSlots(centralExam, TUESDAY)).not.toHaveLength(0);
    await close({ cancelAffected: false });

    expect(await doctorSlots(TUESDAY)).toHaveLength(0);
    expect(await examSlots(centralExam, TUESDAY)).toHaveLength(0);
    expect(await examSlots(southExam, TUESDAY)).not.toHaveLength(0);
    expect(await doctorSlots(WEDNESDAY)).not.toHaveLength(0);

    const token = await createPatient(context, 'tenta.dia.fechado@email.com');
    const refused = await call(
      'post',
      '/api/appointments',
      { doctorId: doctor.id, specialtyId: doctor.specialty.id, visitType: 'routine', startsAt: slot(TUESDAY, '13:00') },
      token,
    ).expect(422);
    expect(refused.body).toMatchObject({ code: 'UNIT_CLOSED', fields: { startsAt: expect.any(String) as unknown } });
    const exam = await call('post', '/api/exam-bookings', { ...centralExam, startsAt: slot(TUESDAY, '13:00') }, token).expect(422);
    expect(exam.body).toMatchObject({ code: 'UNIT_CLOSED' });

    const { token: patient, booking } = await bookAppointment(slot(WEDNESDAY, '13:00'));
    const moved = await rescheduleOn(context, '/api/appointments', patient, booking.id, {
      startsAt: booking.startsAt,
      newStartsAt: slot(TUESDAY, '14:00'),
    }).expect(422);
    expect(moved.body).toMatchObject({ code: 'UNIT_CLOSED', fields: { newStartsAt: expect.any(String) as unknown } });
  });

  it('closes every unit when unitIds is null', async () => {
    await clear();
    await close({ unitIds: null, startsOn: THURSDAY, endsOn: THURSDAY, cancelAffected: false });
    expect(await examSlots(southExam, THURSDAY)).toHaveLength(0);
    expect(await doctorSlots(THURSDAY)).toHaveLength(0);
  });
});

describe('impact and cancellation', () => {
  it('previews the affected bookings and cancels them atomically, notifying patients and doctors once', async () => {
    await clear();
    const appointment = await bookAppointment(slot(NEXT_MONDAY, '14:00'));
    const exam = await bookExam(centralExam, slot(NEXT_MONDAY, '14:00'));
    const elsewhere = await bookExam(southExam, slot(NEXT_MONDAY, '14:00'));
    const period = { unitIds: [doctor.unit.id], startsOn: NEXT_MONDAY, endsOn: NEXT_MONDAY };
    const body = draft(period);

    const impact = (await call('post', `${PATH}/impact`, period).expect(200)).body as {
      total: number;
      items: { id: string; kind: string; patientName: string; doctorName: string | null; examName: string | null }[];
    };
    expect(impact.total).toBe(2);
    expect(impact.items.map((item) => item.id).sort()).toEqual([appointment.booking.id, exam.booking.id].sort());
    expect(impact.items.find((item) => item.kind === 'appointment')?.doctorName).toBe('Dra. Fechamento Teste');
    expect(impact.items.find((item) => item.kind === 'exam')?.examName).toEqual(expect.any(String));

    const created = await close(body);
    expect(created.cancelledBookings).toBe(2);
    expect(await auditCount('unit_closure.bookings_cancelled')).toBe(1);
    expect(created.items).toHaveLength(1);
    expect(await bookingRow(appointment.booking.id)).toEqual({
      status: 'cancelled',
      cancelled_by_role: 'admin',
      cancel_reason: 'Reforma elétrica',
    });
    expect((await bookingRow(exam.booking.id))?.status).toBe('cancelled');
    expect((await bookingRow(elsewhere.booking.id))?.status).toBe('confirmed');

    const notices = await context.db.execute<{ audience_role: string }>(
      sql`select audience_role from notifications where booking_id = ${appointment.booking.id} and type = 'appointment_cancelled' order by audience_role`,
    );
    expect(notices.rows.map((row) => row.audience_role)).toEqual(['doctor', 'patient']);
    const events = await context.db.execute<{ total: number }>(
      sql`select count(*)::int as total from booking_events where booking_id = ${exam.booking.id} and event_type = 'cancelled'`,
    );
    expect(events.rows[0]?.total).toBe(1);

    const retried = await close(body);
    expect(retried.cancelledBookings).toBe(0);
    expect(retried.items.map((item) => item.id)).toEqual(created.items.map((item) => item.id));
    expect((await call('post', `${PATH}/impact`, period).expect(200)).body).toMatchObject({ total: 0 });
  });

  it('keeps the bookings when cancelAffected is false', async () => {
    await clear();
    const { booking } = await bookAppointment(slot(THURSDAY, '16:00'));
    const created = await close({ startsOn: THURSDAY, endsOn: THURSDAY, cancelAffected: false });
    expect(created.cancelledBookings).toBe(0);
    expect((await bookingRow(booking.id))?.status).toBe('pending');
  });
});

describe('listing and deletion', () => {
  it('lists upcoming and past closures, deletes only future ones and audits both', async () => {
    await clear();
    const created = await close({ startsOn: WEDNESDAY, endsOn: THURSDAY });
    await context.db.execute(sql`
      insert into unit_closures (unit_id, starts_on, ends_on, kind, reason)
      values (null, '2026-11-01', '2026-11-02', 'holiday', 'Finados'), (null, '2026-11-20', '2026-11-20', 'holiday', 'Hoje')
    `);
    const upcoming = (await call('get', PATH).expect(200)).body as { items: Closure[]; total: number };
    expect(upcoming.items.map((item) => [item.startsOn, item.deletable])).toEqual([
      ['2026-11-20', false],
      [WEDNESDAY, true],
    ]);
    expect(upcoming.items[1]).toMatchObject({ unit: { id: doctor.unit.id }, kind: 'maintenance', reason: 'Reforma elétrica' });
    const past = (await call('get', `${PATH}?when=past`).expect(200)).body as { items: Closure[] };
    expect(past.items.map((item) => item.reason)).toEqual(['Finados']);

    const today = upcoming.items[0]?.id ?? '';
    expect((await call('delete', `${PATH}/${today}`).expect(422)).body).toMatchObject({ code: 'CLOSURE_STARTED' });
    await call('delete', `${PATH}/${created.items[0]?.id ?? ''}`).expect(204);
    await call('delete', `${PATH}/${UNKNOWN_ID}`).expect(404);
    expect(await auditCount('unit_closure.created')).toBeGreaterThan(0);
    expect(await auditCount('unit_closure.deleted')).toBe(1);
  });
});

describe('holidays', () => {
  it('lists the year flagged as registered or past and imports the chosen ones once', async () => {
    await clear();
    const year = (await call('get', `${PATH}/holidays?year=2026`).expect(200)).body as {
      items: { date: string; registered: boolean; past: boolean; name: string }[];
    };
    expect(year.items.find((item) => item.date === '2026-01-01')?.past).toBe(true);
    expect(year.items.find((item) => item.date === '2026-12-25')).toMatchObject({ past: false, registered: false, name: 'Natal' });

    const imported = (
      await call('post', `${PATH}/holidays`, { dates: ['2026-12-25', '2027-01-01'] }).expect(201)
    ).body as Created;
    expect(imported.items.map((item) => [item.startsOn, item.unit, item.kind])).toEqual([
      ['2026-12-25', null, 'holiday'],
      ['2027-01-01', null, 'holiday'],
    ]);
    const again = (await call('post', `${PATH}/holidays`, { dates: ['2026-12-25'] }).expect(201)).body as Created;
    expect(again.items[0]?.id).toBe(imported.items[0]?.id);
    const after = (await call('get', `${PATH}/holidays?year=2026`).expect(200)).body as typeof year;
    expect(after.items.find((item) => item.date === '2026-12-25')?.registered).toBe(true);

    expect((await call('post', `${PATH}/holidays`, { dates: ['2026-12-24'] }).expect(422)).body).toMatchObject({
      code: 'NOT_A_HOLIDAY',
    });
    expect((await call('post', `${PATH}/holidays`, { dates: ['2026-11-02'] }).expect(422)).body).toMatchObject({
      code: 'NOT_A_HOLIDAY',
    });
    expect((await call('get', `${PATH}/holidays?year=2030`).expect(422)).body).toMatchObject({ code: 'YEAR_OUT_OF_RANGE' });
    expect((await call('post', `${PATH}/holidays`, { dates: ['2030-01-01'] }).expect(422)).body).toMatchObject({
      code: 'YEAR_OUT_OF_RANGE',
    });
  });

  it('answers in English when asked', async () => {
    const year = await call('get', `${PATH}/holidays?year=2027`).set('Accept-Language', 'en').expect(200);
    expect((year.body as { items: { key: string; name: string }[] }).items.find((item) => item.key === 'christmas')?.name).toBe(
      'Christmas Day',
    );
  });
});

describe('doctor notice', () => {
  it('shows the upcoming closures of the doctor unit, including all-unit ones', async () => {
    await clear();
    await close({ startsOn: WEDNESDAY, endsOn: WEDNESDAY, cancelAffected: false });
    await close({ unitIds: null, startsOn: THURSDAY, endsOn: THURSDAY, kind: 'holiday', reason: 'Feriado', cancelAffected: false });
    await close({
      unitIds: [southExam.unitId],
      startsOn: TUESDAY,
      endsOn: TUESDAY,
      cancelAffected: false,
    });
    const notice = (await call('get', '/api/doctor/closures', undefined, doctorToken).expect(200)).body as {
      items: { startsOn: string; allUnits: boolean; reason: string }[];
    };
    expect(notice.items.map((item) => [item.startsOn, item.allUnits])).toEqual([
      [WEDNESDAY, false],
      [THURSDAY, true],
    ]);
  });
});

describe('example account', () => {
  it('cannot create, import or delete closures because the daily restore would not undo them', async () => {
    await context.modules.seed.service.seedMultiProfile();
    const token = ((await login(context.app, { email: EXAMPLE_MULTI.email, password: EXAMPLE_MULTI.password })).body as {
      token: string;
    }).token;
    const restricted = { code: 'EXAMPLE_ACCOUNT_RESTRICTED' };
    expect((await call('post', PATH, draft(), token).expect(403)).body).toMatchObject(restricted);
    expect((await call('post', `${PATH}/holidays`, { dates: ['2026-12-25'] }, token).expect(403)).body).toMatchObject(restricted);
    expect((await call('delete', `${PATH}/${UNKNOWN_ID}`, undefined, token).expect(403)).body).toMatchObject(restricted);
    await call('get', PATH, undefined, token).expect(200);
  });
});
