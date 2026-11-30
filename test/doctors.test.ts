import { sql } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { EXAMPLE_DOCTOR } from '@/modules/seed/seed.data.js';
import { UNKNOWN_ID } from './support/agenda.js';
import {
  availability,
  doctorNamed,
  listDoctors,
  setupClinic,
  type Availability,
  type Clinic,
  type DoctorPage,
} from './support/doctors.js';
import { anyText, as, createAdmin } from './support/users.js';

const SAMPLE_NAMES = [
  'Dr. Carlos Mendes',
  'Dr. João Silveira',
  'Dr. Rafael Costa',
  'Dra. Ana Ferreira',
  'Dra. Beatriz Lima',
];

const namesOf = (response: request.Response) => (response.body as DoctorPage).items.map((item) => item.fullName);

let context: Clinic;

beforeAll(async () => {
  context = await setupClinic();
}, 60_000);

describe('doctor routes', () => {
  it('require a session and the patient role', async () => {
    const admin = await createAdmin(context, 'paulo@email.com');
    const doctor = await doctorNamed(context, 'Dr. Carlos Mendes');
    const period = { from: '2026-11-23', to: '2026-11-23' };

    expect((await request(context.app).get('/api/doctors')).status).toBe(401);
    expect((await request(context.app).get(`/api/doctors/${doctor.id}/availability`).query(period)).status).toBe(401);
    expect((await listDoctors(context, admin)).body).toMatchObject({ code: 'FORBIDDEN' });
    expect((await listDoctors(context, admin)).status).toBe(403);
    expect((await availability(context, admin, doctor.id, period)).status).toBe(403);
  });
});

describe('GET /api/doctors', () => {
  it('lists active doctors with specialty, unit and registry', async () => {
    const response = await listDoctors(context, context.patient).expect(200);
    const page = response.body as DoctorPage;
    const carlos = page.items.find((item) => item.fullName === 'Dr. Carlos Mendes');

    expect(response.headers['cache-control']).toBe('no-store');
    expect(page).toMatchObject({ page: 1, pageSize: 20, total: 5 });
    expect(namesOf(response).toSorted()).toEqual(SAMPLE_NAMES);
    expect(carlos).toEqual({
      id: anyText,
      fullName: 'Dr. Carlos Mendes',
      specialty: { id: anyText, name: 'Cardiologia', council: 'CRM' },
      specialties: [{ id: carlos?.specialty.id, name: 'Cardiologia', council: 'CRM', rqe: null }],
      unit: {
        id: anyText,
        name: 'Unidade Central',
        address: 'Rua das Flores, 123 - Centro, São Paulo - SP',
        phone: '+551133334444',
      },
      registry: { number: '98321', uf: 'SP' },
      seenBefore: false,
    });
  });

  it('shows the example doctor to every patient', async () => {
    const patient = await listDoctors(context, context.patient).expect(200);
    const example = await listDoctors(context, context.examplePatient).expect(200);

    expect(namesOf(patient).toSorted()).toEqual(SAMPLE_NAMES);
    expect(namesOf(example)).toEqual(namesOf(patient));
    expect(SAMPLE_NAMES).toContain(EXAMPLE_DOCTOR.fullName);
  });

  it('filters by specialty, primary or not', async () => {
    const carlos = await doctorNamed(context, 'Dr. Carlos Mendes');

    const response = await listDoctors(context, context.patient, { specialtyId: carlos.specialty.id }).expect(200);

    expect(namesOf(response).toSorted()).toEqual(['Dr. Carlos Mendes', 'Dr. João Silveira']);
  });

  it('finds one doctor by id', async () => {
    const carlos = await doctorNamed(context, 'Dr. Carlos Mendes');

    const response = await listDoctors(context, context.patient, { id: carlos.id }).expect(200);

    expect(namesOf(response)).toEqual(['Dr. Carlos Mendes']);
  });

  it('searches the name ignoring accents and case, with wildcards escaped', async () => {
    expect(namesOf(await listDoctors(context, context.patient, { search: 'BEATRIZ' }).expect(200))).toEqual([
      'Dra. Beatriz Lima',
    ]);
    expect(namesOf(await listDoctors(context, context.patient, { search: 'joao' }).expect(200))).toEqual([
      EXAMPLE_DOCTOR.fullName,
    ]);
    expect(namesOf(await listDoctors(context, context.patient, { search: 'JOÃO' }).expect(200))).toEqual([
      EXAMPLE_DOCTOR.fullName,
    ]);
    expect(namesOf(await listDoctors(context, context.patient, { search: '%' }).expect(200))).toEqual([]);
    expect(namesOf(await listDoctors(context, context.patient, { search: 'Dr_' }).expect(200))).toEqual([]);
  });

  it('paginates', async () => {
    const first = (await listDoctors(context, context.patient, { pageSize: 3 }).expect(200)).body as DoctorPage;
    const second = (await listDoctors(context, context.patient, { pageSize: 3, page: 2 }).expect(200))
      .body as DoctorPage;

    expect(first.items).toHaveLength(3);
    expect(second).toMatchObject({ page: 2, pageSize: 3, total: 5 });
    expect(second.items).toHaveLength(2);
    expect([...first.items, ...second.items].map((item) => item.fullName).toSorted()).toEqual(SAMPLE_NAMES);
  });

  it('rejects invalid filters', async () => {
    for (const query of [{ specialtyId: 'abc' }, { id: 'abc' }, { pageSize: 51 }, { search: 'a'.repeat(121) }, { role: 'doctor' }]) {
      const response = await listDoctors(context, context.patient, query);
      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'VALIDATION_ERROR' });
    }
  });
});

describe('GET /api/doctors/:id/availability', () => {
  it('returns only the days with free slots in São Paulo time', async () => {
    const carlos = await doctorNamed(context, 'Dr. Carlos Mendes');

    const response = await availability(context, context.patient, carlos.id, {
      from: '2026-11-20',
      to: '2026-11-23',
    }).expect(200);
    const { days } = response.body as Availability;

    expect(response.headers['cache-control']).toBe('no-store');
    expect(days.map((day) => day.date)).toEqual(['2026-11-20', '2026-11-23']);
    expect(days[0]?.slots).toHaveLength(12);
    expect(days[0]?.slots[0]).toEqual({ startsAt: '2026-11-20T13:00:00.000Z', endsAt: '2026-11-20T13:30:00.000Z' });
    expect(days[1]?.slots).toHaveLength(16);
    expect(days[1]?.slots[0]).toEqual({ startsAt: '2026-11-23T11:00:00.000Z', endsAt: '2026-11-23T11:30:00.000Z' });
    expect(days[1]?.slots.at(-1)).toEqual({ startsAt: '2026-11-23T19:30:00.000Z', endsAt: '2026-11-23T20:00:00.000Z' });
  });

  it('uses the appointment duration of the doctor specialty', async () => {
    const ana = await doctorNamed(context, 'Dra. Ana Ferreira');

    const response = await availability(context, context.patient, ana.id, { from: '2026-11-23', to: '2026-11-23' });
    const slots = (response.body as Availability).days[0]?.slots ?? [];

    expect(slots).toHaveLength(12);
    expect(slots.slice(0, 2).map((slot) => slot.startsAt)).toEqual([
      '2026-11-23T11:00:00.000Z',
      '2026-11-23T11:40:00.000Z',
    ]);
    expect(slots.at(-1)).toEqual({ startsAt: '2026-11-23T19:20:00.000Z', endsAt: '2026-11-23T20:00:00.000Z' });
  });

  it('stops at the booking horizon', async () => {
    const carlos = await doctorNamed(context, 'Dr. Carlos Mendes');

    const response = await availability(context, context.patient, carlos.id, { from: '2027-01-15', to: '2027-01-31' });
    const { days } = response.body as Availability;

    expect(days.at(-1)?.date).toBe('2027-01-19');
    expect(days.at(-1)?.slots.at(-1)?.startsAt).toBe('2027-01-19T12:00:00.000Z');
  });

  it('accepts up to 31 days and rejects invalid periods', async () => {
    const carlos = await doctorNamed(context, 'Dr. Carlos Mendes');
    const rejected = [
      {},
      { from: '2026-11-20' },
      { from: '2026-13-01', to: '2026-13-02' },
      { from: '2026-02-30', to: '2026-03-01' },
      { from: '20261120', to: '20261121' },
      { from: '2026-11-23', to: '2026-11-22' },
      { from: '2026-11-20', to: '2026-12-21' },
      { from: '2026-11-20', to: '2026-11-21', extra: 'x' },
    ];

    expect(
      (await availability(context, context.patient, carlos.id, { from: '2026-11-20', to: '2026-12-20' })).status,
    ).toBe(200);
    for (const query of rejected) {
      const response = await availability(context, context.patient, carlos.id, query);
      expect(response.status, JSON.stringify(query)).toBe(400);
      expect(response.body).toMatchObject({ code: 'VALIDATION_ERROR' });
    }
    const invalidId = await availability(context, context.patient, 'abc', { from: '2026-11-20', to: '2026-11-21' });
    expect(invalidId.status).toBe(400);
  });

  it('answers 404 for unknown doctors and shows the example doctor to any patient', async () => {
    const exampleDoctor = await doctorNamed(context, EXAMPLE_DOCTOR.fullName);
    const period = { from: '2026-11-23', to: '2026-11-23' };
    const patientId = ((await request(context.app).get('/api/me').set(as(context.patient))).body as { id: string }).id;

    const unknown = await availability(context, context.patient, UNKNOWN_ID, period);
    const notDoctor = await availability(context, context.patient, patientId, period);
    const shown = await availability(context, context.patient, exampleDoctor.id, period);

    expect(unknown.status).toBe(404);
    expect(unknown.body).toEqual({ message: 'Médico não encontrado.', code: 'NOT_FOUND' });
    expect(notDoctor.status).toBe(404);
    expect(shown.status).toBe(200);
    expect((shown.body as Availability).days[0]?.slots).toHaveLength(16);
  });

  it('leaves out inactive days, deactivated doctors, inactive specialties and units, and missing profiles', async () => {
    const carlos = await doctorNamed(context, 'Dr. Carlos Mendes');
    const beatriz = await doctorNamed(context, 'Dra. Beatriz Lima');
    const rafael = await doctorNamed(context, 'Dr. Rafael Costa');
    const ana = await doctorNamed(context, 'Dra. Ana Ferreira');
    const joao = await doctorNamed(context, EXAMPLE_DOCTOR.fullName);
    const patientId = ((await request(context.app).get('/api/me').set(as(context.patient))).body as { id: string }).id;
    const week = { from: '2026-11-23', to: '2026-11-27' };

    await context.db.execute(
      sql`update doctor_schedule_days set is_active = false where doctor_id = ${carlos.id} and weekday = 1`,
    );
    await context.db.execute(sql`update users set deactivated_at = now() where id in (${beatriz.id}, ${joao.id})`);
    await context.db.execute(sql`update specialties set is_active = false where id = ${rafael.specialty.id}`);
    await context.db.execute(sql`
      with closed as (
        insert into units (name, address, phone, is_active)
        values ('Unidade Norte', 'Rua do Norte, 10 - São Paulo - SP', '+551144445555', false) returning id
      )
      update doctor_profiles set unit_id = (select id from closed) where user_id = ${ana.id}
    `);
    await context.db.execute(sql`insert into user_roles (user_id, role) values (${patientId}, 'doctor')`);

    const days = ((await availability(context, context.patient, carlos.id, week)).body as Availability).days;
    const listed = namesOf(await listDoctors(context, context.patient).expect(200));
    const withoutProfile = namesOf(await listDoctors(context, context.patient, { search: 'Ana Maria' }).expect(200));

    expect(days.map((day) => day.date)).toEqual(['2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27']);
    for (const id of [beatriz.id, joao.id, rafael.id, ana.id, patientId]) {
      expect((await availability(context, context.patient, id, week)).status).toBe(404);
    }
    expect(listed).toEqual(['Dr. Carlos Mendes']);
    expect(withoutProfile).toEqual([]);
  });
});
