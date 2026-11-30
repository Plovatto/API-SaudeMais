import { sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { listDoctors, setupClinic, type Clinic, type DoctorPage } from './support/doctors.js';
import { anyText } from './support/users.js';

const councilKey = expect.stringMatching(/_council_fkey$/) as unknown;

let context: Clinic;
let doctorId: string;
let cardiology: string;
let dermatology: string;
let nutrition: string;

const idOf = async (name: string) =>
  (await context.db.execute<{ id: string }>(sql`select id from specialties where name = ${name}`)).rows[0]?.id ?? '';

const constraintOf = (statement: ReturnType<typeof sql>) =>
  expect(context.db.execute(statement)).rejects.toMatchObject({ cause: { constraint: anyText } });

beforeAll(async () => {
  context = await setupClinic();
  cardiology = await idOf('Cardiologia');
  dermatology = await idOf('Dermatologia');
  nutrition = await idOf('Nutrição');
  const doctor = await context.db.execute<{ id: string }>(
    sql`select user_id as id from doctor_profiles where specialty_id = ${cardiology} limit 1`,
  );
  doctorId = doctor.rows[0]?.id ?? '';
}, 60_000);

describe('doctor_specialties constraints', () => {
  it('migrates every doctor with the current specialty as the primary one at position 0', async () => {
    const rows = await context.db.execute<{ missing: number }>(sql`
      select count(*)::int as missing from doctor_profiles p
      where not exists (
        select 1 from doctor_specialties s
        where s.doctor_id = p.user_id and s.specialty_id = p.specialty_id and s.position = 0
      )
    `);

    expect(rows.rows).toEqual([{ missing: 0 }]);
  });

  it('keeps the primary specialty check deferred to the end of the transaction', async () => {
    const rows = await context.db.execute<{ condeferrable: boolean; condeferred: boolean }>(sql`
      select condeferrable, condeferred from pg_constraint where conname = 'doctor_profiles_primary_specialty_fkey'
    `);

    expect(rows.rows).toEqual([{ condeferrable: true, condeferred: true }]);
  });

  it('refuses a primary specialty that is not in the list of the doctor', async () => {
    await expect(
      context.db.execute(sql`update doctor_profiles set specialty_id = ${dermatology} where user_id = ${doctorId}`),
    ).rejects.toMatchObject({ cause: { constraint: 'doctor_profiles_primary_specialty_fkey' } });
  });

  it('refuses a primary specialty listed in another position', async () => {
    await expect(
      context.db.execute(sql`
        with listed as (
          insert into doctor_specialties (doctor_id, specialty_id, council, position)
          values (${doctorId}, ${dermatology}, 'CRM', 1)
        )
        update doctor_profiles set specialty_id = ${dermatology} where user_id = ${doctorId}
      `),
    ).rejects.toMatchObject({ cause: { constraint: 'doctor_profiles_primary_specialty_fkey' } });
  });

  it('refuses a specialty of another council, a repeated position and a malformed RQE', async () => {
    await expect(
      context.db.execute(sql`
        insert into doctor_specialties (doctor_id, specialty_id, council, position)
        values (${doctorId}, ${nutrition}, 'CRN', 1)
      `),
    ).rejects.toMatchObject({ cause: { constraint: councilKey } });
    await expect(
      context.db.execute(sql`
        insert into doctor_specialties (doctor_id, specialty_id, council, position)
        values (${doctorId}, ${nutrition}, 'CRM', 1)
      `),
    ).rejects.toMatchObject({ cause: { constraint: councilKey } });
    await expect(
      context.db.execute(sql`
        insert into doctor_specialties (doctor_id, specialty_id, council, position)
        values (${doctorId}, ${dermatology}, 'CRM', 0)
      `),
    ).rejects.toMatchObject({ cause: { constraint: 'doctor_specialties_doctor_position_key' } });
    await constraintOf(sql`
      insert into doctor_specialties (doctor_id, specialty_id, council, position, rqe)
      values (${doctorId}, ${dermatology}, 'CRM', 1, '0123')
    `);
    await constraintOf(sql`
      insert into doctor_specialties (doctor_id, specialty_id, council, position)
      values (${doctorId}, ${dermatology}, 'CRM', 10)
    `);
  });

  it('refuses removing the primary specialty while it is still the primary one', async () => {
    await expect(
      context.db.execute(sql`delete from doctor_specialties where doctor_id = ${doctorId} and position = 0`),
    ).rejects.toMatchObject({ cause: { constraint: 'doctor_profiles_primary_specialty_fkey' } });
  });

  it('lists a doctor by an active specialty when the primary one was deactivated in the catalog', async () => {
    await context.db.execute(sql`
      insert into doctor_specialties (doctor_id, specialty_id, council, position) values (${doctorId}, ${dermatology}, 'CRM', 1)
    `);
    await context.db.execute(sql`update specialties set is_active = false where id = ${cardiology}`);

    const page = (await listDoctors(context, context.patient, { specialtyId: dermatology }).expect(200)).body as DoctorPage;
    const byPrimary = (await listDoctors(context, context.patient, { specialtyId: cardiology }).expect(200))
      .body as DoctorPage;
    const doctor = page.items.find((item) => item.id === doctorId);

    expect(doctor?.specialty).toMatchObject({ id: dermatology, name: 'Dermatologia' });
    expect(doctor?.specialties.map(({ id }) => id)).toEqual([dermatology]);
    expect(byPrimary.items).toEqual([]);
    await context.db.execute(sql`update specialties set is_active = true where id = ${cardiology}`);
    await context.db.execute(sql`delete from doctor_specialties where doctor_id = ${doctorId} and position = 1`);
  });

  it('keeps the specialty limit of the policy between 1 and 10', async () => {
    for (const value of [0, 11])
      await expect(
        context.db.execute(sql`update settings set max_doctor_specialties = ${value}`),
      ).rejects.toMatchObject({ cause: { constraint: 'settings_max_doctor_specialties_check' } });
  });
});
