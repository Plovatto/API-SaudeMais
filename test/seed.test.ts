import { sql, type SQL } from 'drizzle-orm';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { activeFutureCounts, activeLimits } from '@/modules/bookings/bookings.repository.js';
import { ensureIcdCatalog } from '@/modules/icd-codes/icd-codes.catalog.js';
import { DEMO_CHARTS, EXAMPLE_PATIENT_DOCUMENTS } from '@/modules/seed/seed.clinical-data.js';
import { EXAMPLE_DOCTOR, EXAMPLE_DOCTOR_PROFILE, EXAMPLE_PATIENT, SAMPLE_BOOKINGS } from '@/modules/seed/seed.data.js';
import { seedTarget } from '@/modules/seed/seed-guard.js';
import { DemoCertificateAuthority, ed25519PrivateKey, newDemoCa } from '@/sign-simulator/provider.js';
import { MINUTE } from '@/lib/time.js';
import { as, buildUsersApp, HOUR, login } from './support/users.js';

const demoIcdCodes = [...new Set(DEMO_CHARTS.flatMap(({ problems }) => (problems ?? []).map(({ icd }) => icd)))];

const loadDemoIcdCodes = (db: Awaited<ReturnType<typeof buildUsersApp>>['db']) =>
  ensureIcdCatalog(
    db,
    demoIcdCodes.map((code) => ({ code, name: `Código ${code}` })),
  );

const tables = [
  'users',
  'user_roles',
  'specialties',
  'units',
  'unit_hours',
  'exam_types',
  'unit_exam_offers',
  'doctor_profiles',
  'content_translations',
];

async function counts(db: Awaited<ReturnType<typeof buildUsersApp>>['db']) {
  const result: Record<string, number> = {};
  for (const table of tables) {
    const rows = await db.execute<{ total: number }>(sql.raw(`select count(*)::int as total from ${table}`));
    result[table] = rows.rows[0]?.total ?? 0;
  }
  return result;
}

describe('sample data', () => {
  it('creates the example doctor with a doctor profile', async () => {
    const context = await buildUsersApp();

    await context.modules.seed.service.seed();

    const response = await login(context.app, { email: EXAMPLE_DOCTOR.email, password: EXAMPLE_DOCTOR.password });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ user: { fullName: 'Dr. João Silveira', roles: ['doctor', 'patient'] } });
    const profile = await context.db.execute<{ council: string; registry_uf: string }>(sql`
      select council, registry_uf from doctor_profiles join users on users.id = user_id
      where email = ${EXAMPLE_DOCTOR.email}
    `);
    expect(profile.rows).toEqual([{ council: 'CRM', registry_uf: 'SP' }]);
  });

  it('seeds catalogs, doctors and patients without duplicating anything on a second run', async () => {
    const context = await buildUsersApp();

    await context.modules.seed.service.seed();
    const first = await counts(context.db);
    await context.modules.seed.service.seed();

    expect(await counts(context.db)).toEqual(first);
    expect(first).toMatchObject({
      specialties: 5,
      units: 2,
      unit_hours: 11,
      exam_types: 5,
      unit_exam_offers: 8,
      doctor_profiles: 5,
    });
  });

  it('seeds reviewed English texts for the catalog without overwriting an admin review', async () => {
    const context = await buildUsersApp();
    await context.modules.seed.service.seed();
    await context.db.execute(
      sql`update content_translations set text = 'Heart care' where text = 'Cardiology' and origin = 'human'`,
    );

    await context.modules.seed.service.seed();

    const rows = await context.db.execute<{ entity_type: string; field: string; text: string }>(sql`
      select entity_type, field, text from content_translations where locale = 'en' and origin = 'human'
      order by entity_type, field, text
    `);
    expect(rows.rows).toContainEqual({ entity_type: 'specialty', field: 'name', text: 'Heart care' });
    expect(rows.rows).toContainEqual({ entity_type: 'unit', field: 'name', text: 'Central Unit' });
    expect(rows.rows).toContainEqual({
      entity_type: 'exam_type',
      field: 'preparation_notes',
      text: '8-hour fast. Water is allowed.',
    });
    expect(rows.rows.filter(({ text }) => text === 'Cardiology')).toEqual([]);
  });

  it('runs again after the admin changed a sample account', async () => {
    const context = await buildUsersApp();
    await context.modules.seed.service.seed();
    await context.db.execute(sql`
      delete from user_roles where role = 'doctor'
        and user_id = (select id from users where email = 'ana.ferreira@saudemais.test')
    `);

    await expect(context.modules.seed.service.seed()).resolves.toEqual([]);
  });

  it('keeps a catalog item the admin already created under the same name', async () => {
    const context = await buildUsersApp();
    await context.db.execute(
      sql`insert into specialties (name, council, appointment_duration_min) values ('clínica geral', 'CRM', 45)`,
    );

    await context.modules.seed.service.seed();

    const rows = await context.db.execute<{ appointment_duration_min: number }>(
      sql`select appointment_duration_min from specialties where name = 'Clínica Geral'`,
    );
    expect(rows.rows).toEqual([{ appointment_duration_min: 45 }]);
  });

  it('adds no opening hours to a unit the admin already created', async () => {
    const context = await buildUsersApp();
    await context.db.execute(
      sql`insert into units (name, address, phone) values ('Unidade Central', 'Rua das Flores, 10', '+5511999990000')`,
    );
    await loadDemoIcdCodes(context.db);

    await expect(context.modules.seed.service.seed()).resolves.toEqual([]);

    expect(await counts(context.db)).toMatchObject({ units: 2, unit_hours: 5, doctor_profiles: 5 });
  });

  it('skips the example doctor profile with a warning when its unit was deactivated', async () => {
    const context = await buildUsersApp();
    await context.db.execute(sql`
      insert into units (name, address, phone, is_active)
      values ('Unidade Central', 'Rua das Flores, 10', '+5511999990000', false)
    `);

    const warnings = await context.modules.seed.service.seed();

    expect(warnings).toHaveLength(3);
    for (const warning of warnings) expect(warning).toContain('Unidade Central is missing or inactive');
    expect(await counts(context.db)).toMatchObject({ doctor_profiles: 2, unit_hours: 5 });
    const response = await login(context.app, { email: EXAMPLE_DOCTOR.email, password: EXAMPLE_DOCTOR.password });
    expect(response.body).toMatchObject({ user: { roles: ['patient'] } });
  });

  it('grants neither the role nor the profile when the reserved registry is already taken', async () => {
    const context = await buildUsersApp();
    await context.db.execute(sql`
      with s as (
        insert into specialties (name, council, appointment_duration_min) values ('Cardiologia', 'CRM', 30) returning id
      ), u as (
        insert into units (name, address, phone) values ('Unidade Sul', 'Av. Ipiranga, 987', '+551155556666') returning id
      ), p as (
        insert into users (full_name, email, password_hash) values ('Outra Pessoa', 'outra@email.com', 'x') returning id
      ), profile as (
        insert into doctor_profiles (user_id, specialty_id, council, unit_id, registry_number, registry_uf)
        select p.id, s.id, 'CRM', u.id, ${EXAMPLE_DOCTOR_PROFILE.registryNumber}, ${EXAMPLE_DOCTOR_PROFILE.registryUf}
        from p, s, u
        returning user_id, specialty_id, council
      )
      insert into doctor_specialties (doctor_id, specialty_id, council, position)
      select user_id, specialty_id, council, 0 from profile
    `);

    const warnings = await context.modules.seed.service.seed();

    expect(warnings).toEqual([expect.stringContaining('already in use')]);
    const response = await login(context.app, { email: EXAMPLE_DOCTOR.email, password: EXAMPLE_DOCTOR.password });
    expect(response.body).toMatchObject({ user: { roles: ['patient'] } });
  });

  it('gives sample doctor profiles only to accounts it created', async () => {
    const context = await buildUsersApp();
    await context.modules.users.service.ensureAccount({
      fullName: 'Ana Ferreira',
      email: 'ana.ferreira@saudemais.test',
      password: 'senha-propria-123',
      roles: ['patient'],
    });

    await context.modules.seed.service.seed();

    const rows = await context.db.execute<{ total: number }>(sql`
      select count(*)::int as total from doctor_profiles
      join users on users.id = user_id where email = 'ana.ferreira@saudemais.test'
    `);
    expect(rows.rows[0]?.total).toBe(0);
  });

  it('looks exam types up by code only', async () => {
    const context = await buildUsersApp();
    await context.db.execute(sql`
      insert into exam_types (code, name, kind, duration_min) values ('hemograma_completo', 'Hemograma', 'lab', 15)
    `);

    await context.modules.seed.service.seed();

    const rows = await context.db.execute<{ code: string }>(
      sql`select code from exam_types where code like 'hemograma%' order by code`,
    );
    expect(rows.rows).toEqual([{ code: 'hemograma_completo' }]);
  });
});

async function bookingsOf(db: Awaited<ReturnType<typeof buildUsersApp>>['db'], email: string) {
  const rows = await db.execute<{ kind: string; status: string }>(
    sql`select kind, status from bookings join users on users.id = bookings.patient_id where users.email = ${email}`,
  );
  return rows.rows.map(({ kind, status }) => `${kind}:${status}`).sort();
}

const exampleLogin = (context: Awaited<ReturnType<typeof buildUsersApp>>, password = EXAMPLE_PATIENT.password) =>
  login(context.app, { email: EXAMPLE_PATIENT.email, password });

describe('example accounts', () => {
  async function seeded() {
    const context = await buildUsersApp();
    await context.modules.seed.service.seed();
    return context;
  }

  it('creates the example patient once with its sample bookings, inside the active booking limit', async () => {
    const context = await seeded();
    const signedIn = await exampleLogin(context).expect(200);
    const { user, token } = signedIn.body as { user: { id: string }; token: string };
    const unread = await request(context.app)
      .get('/api/notifications/unread-count')
      .query({ role: 'patient' })
      .set(as(token))
      .expect(200);
    const results = SAMPLE_BOOKINGS.reduce(
      (total, seed) => total + (seed.kind === 'exam' ? (seed.results?.length ?? 0) : 0),
      0,
    );
    const documents = EXAMPLE_PATIENT_DOCUMENTS.flatMap((visit) => visit.documents).length;

    expect(await bookingsOf(context.db, EXAMPLE_PATIENT.email)).toEqual([
      'appointment:completed',
      'appointment:completed',
      'appointment:confirmed',
      'appointment:confirmed',
      'appointment:pending',
      'exam:completed',
      'exam:confirmed',
    ]);
    expect(unread.body).toEqual({ count: results + documents });
    const active = await activeFutureCounts(context.db, user.id, context.clock.now());
    const limits = await activeLimits(context.db);
    expect(active.appointment + active.exam).toBeLessThan(limits.maxActiveBookings);
    expect(active.appointment).toBeLessThan(limits.maxActiveAppointments);
    expect(active.exam).toBeLessThan(limits.maxActiveExams);

    context.clock.advance(24 * HOUR);
    await context.modules.seed.service.seed();

    expect(await bookingsOf(context.db, EXAMPLE_PATIENT.email)).toHaveLength(SAMPLE_BOOKINGS.length);
  });

  it('never restores an example account the admin or its owner changed', async () => {
    const context = await seeded();
    const { token } = (await exampleLogin(context).expect(200)).body as { token: string };
    await request(context.app)
      .post('/api/me/password')
      .set(as(token))
      .send({
        currentPassword: EXAMPLE_PATIENT.password,
        password: 'nova-senha-456',
        passwordConfirmation: 'nova-senha-456',
      })
      .expect(204);
    await context.db.execute(sql`update users set full_name = 'Outro Nome' where email = ${EXAMPLE_PATIENT.email}`);
    await context.db.execute(sql`update users set deactivated_at = now() where email = ${EXAMPLE_DOCTOR.email}`);

    context.clock.advance(24 * HOUR);
    await context.modules.seed.service.seed();

    await exampleLogin(context).expect(401);
    const renamed = await exampleLogin(context, 'nova-senha-456').expect(200);
    expect(renamed.body).toMatchObject({ user: { fullName: 'Outro Nome' } });
    await request(context.app)
      .post('/api/users/login')
      .send({ email: EXAMPLE_DOCTOR.email, password: EXAMPLE_DOCTOR.password })
      .expect(403);
    expect(await bookingsOf(context.db, EXAMPLE_PATIENT.email)).toHaveLength(SAMPLE_BOOKINGS.length);
  });

  it('fills only the missing identity fields of the example patient so it can book again', async () => {
    const context = await seeded();
    await context.db.execute(
      sql`update users set cpf = null, sex = null, birth_date = '1990-01-02' where email = ${EXAMPLE_PATIENT.email}`,
    );

    context.clock.advance(24 * HOUR);
    await context.modules.seed.service.seed();

    const rows = await context.db.execute<{ cpf: string; sex: string; birth_date: string }>(
      sql`select cpf, sex, birth_date::text from users where email = ${EXAMPLE_PATIENT.email}`,
    );
    expect(rows.rows).toEqual([{ cpf: EXAMPLE_PATIENT.identity?.cpf, sex: 'female', birth_date: '1990-01-02' }]);
  });

  it('still fills sex and birth date when another account holds the example CPF', async () => {
    const context = await seeded();
    await context.db.execute(
      sql`update users set cpf = null, sex = null, birth_date = null where email = ${EXAMPLE_PATIENT.email}`,
    );
    await context.db.execute(
      sql`update users set cpf = ${EXAMPLE_PATIENT.identity?.cpf} where email = ${EXAMPLE_DOCTOR.email}`,
    );

    context.clock.advance(24 * HOUR);
    await context.modules.seed.service.seed();

    const rows = await context.db.execute<{ cpf: string | null; sex: string; birth_date: string }>(
      sql`select cpf, sex, birth_date::text from users where email = ${EXAMPLE_PATIENT.email}`,
    );
    expect(rows.rows).toEqual([{ cpf: null, sex: 'female', birth_date: EXAMPLE_PATIENT.identity?.birthDate }]);
  });

  it('leaves an account that already holds an example e-mail untouched and books nothing for it', async () => {
    const context = await buildUsersApp();
    await context.modules.users.service.ensureAccount({
      ...EXAMPLE_PATIENT,
      fullName: 'Pessoa Real',
      password: 'senha-real-123',
    });

    await context.modules.seed.service.seed();

    const response = await exampleLogin(context, 'senha-real-123').expect(200);
    expect(response.body).toMatchObject({ user: { fullName: 'Pessoa Real', roles: ['patient'] } });
    expect(await bookingsOf(context.db, EXAMPLE_PATIENT.email)).toEqual([]);
  });

  it('blocks one future weekday for the example doctor only when it creates the doctor', async () => {
    const context = await seeded();
    const blockedDates = async () =>
      (
        await context.db.execute<{ date: string; reason: string | null }>(sql`
          select t.date::text as date, t.reason from doctor_time_off t join users u on u.id = t.doctor_id
          where u.email = ${EXAMPLE_DOCTOR.email}
        `)
      ).rows;
    const dates = await blockedDates();
    const [blocked] = dates;

    expect(dates).toHaveLength(1);
    expect(blocked?.reason).toBe('Congresso médico');
    expect((blocked?.date ?? '') > '2026-11-21').toBe(true);
    expect([0, 6]).not.toContain(new Date(`${blocked?.date ?? ''}T12:00:00Z`).getUTCDay());

    context.clock.advance(24 * HOUR);
    await context.modules.seed.service.seed();

    expect(await blockedDates()).toEqual(dates);
  });
});

describe('phase 20 demo clinic', () => {
  const ca = newDemoCa();
  const caKey = ed25519PrivateKey(ca.privateKey);
  if (!caKey) throw new Error('Invalid demo CA');
  const authority = new DemoCertificateAuthority(caKey);

  async function demo(signed = true, laterBy = 0) {
    const context = await buildUsersApp(signed ? { signatureCaKeys: [ca.publicKey] } : {});
    await loadDemoIcdCodes(context.db);
    context.clock.advance(laterBy);
    const warnings = await context.modules.seed.service.seed(signed ? { authority } : {});
    return { ...context, warnings };
  }

  type Demo = Awaited<ReturnType<typeof demo>>;

  const rows = async <T extends Record<string, unknown>>({ db }: Demo, query: SQL) => (await db.execute<T>(query)).rows;

  const totals = (context: Demo) =>
    rows<Record<string, number>>(
      context,
      sql`select
        (select count(*)::int from bookings) as bookings,
        (select count(*)::int from clinical_notes) as notes,
        (select count(*)::int from clinical_documents) as documents,
        (select count(*)::int from allergies) as allergies,
        (select count(*)::int from problems) as problems,
        (select count(*)::int from medications) as medications`,
    );

  it('gives the example doctor two specialties with their RQE', async () => {
    const context = await demo();

    const specialties = await rows<{ name: string; rqe: string | null }>(
      context,
      sql`select s.name, ds.rqe from doctor_specialties ds join specialties s on s.id = ds.specialty_id
        join users u on u.id = ds.doctor_id where u.email = ${EXAMPLE_DOCTOR.email} order by ds.position`,
    );

    expect(specialties).toEqual([
      { name: 'Clínica Geral', rqe: '41250' },
      { name: 'Cardiologia', rqe: '41251' },
    ]);
  });

  it('fills the agenda of the day with every visit state and a visit awaiting its record', async () => {
    const context = await demo();

    const agenda = await rows<{ patient: string; status: string; arrived: boolean; started: boolean; day: string }>(
      context,
      sql`select p.full_name as patient, b.status, b.arrived_at is not null as arrived, b.started_at is not null as started,
          to_char(b.starts_at at time zone 'America/Sao_Paulo', 'YYYY-MM-DD') as day
        from bookings b join users p on p.id = b.patient_id join users d on d.id = b.doctor_id
        where d.email = ${EXAMPLE_DOCTOR.email} and b.starts_at >= ${new Date('2026-11-19T03:00:00Z')}
          and b.starts_at < ${new Date('2026-11-21T03:00:00Z')}
        order by b.starts_at`,
    );

    expect(agenda).toEqual([
      { patient: 'Helena Duarte', status: 'confirmed', arrived: false, started: false, day: '2026-11-19' },
      { patient: 'Paulo Silva', status: 'completed', arrived: false, started: false, day: '2026-11-20' },
      { patient: 'Ana Maria Silva', status: 'confirmed', arrived: false, started: false, day: '2026-11-20' },
      { patient: 'Andreia Soares', status: 'confirmed', arrived: true, started: true, day: '2026-11-20' },
      { patient: 'Lucas Oliveira', status: 'confirmed', arrived: true, started: false, day: '2026-11-20' },
      { patient: 'Beatriz Neves', status: 'confirmed', arrived: false, started: false, day: '2026-11-20' },
    ]);
    expect(context.warnings).toEqual([]);
  });

  it('moves a visit of the day to a free slot when the example patient already holds it', async () => {
    const context = await demo(true, 70 * MINUTE);

    const paulo = await rows<{ starts: string; status: string }>(
      context,
      sql`select to_char(b.starts_at at time zone 'America/Sao_Paulo', 'HH24:MI') as starts, b.status
        from bookings b join users p on p.id = b.patient_id
        where p.email = 'paulo.silva@saudemais.test' and b.starts_at >= ${new Date('2026-11-20T03:00:00Z')}`,
    );

    expect(paulo).toEqual([{ starts: '07:30', status: 'completed' }]);
    expect(context.warnings).toEqual([]);
  });

  it('keeps an edited note, an addendum and assessment diagnoses linked to the problems', async () => {
    const context = await demo();

    const notes = await rows<{ patient: string; versions: number; addenda: number; diagnoses: string }>(
      context,
      sql`select p.full_name as patient, n.version as versions,
          (select count(*)::int from clinical_note_addenda a where a.booking_id = n.booking_id) as addenda,
          (select string_agg(i.code || ':' || d.verification, ',' order by i.code) from clinical_note_diagnoses d
            join icd_codes i on i.id = d.icd_code_id where d.booking_id = n.booking_id and d.version = n.version) as diagnoses
        from clinical_notes n join bookings b on b.id = n.booking_id join users p on p.id = b.patient_id
        order by b.starts_at`,
    );
    const linked = await rows<{ code: string; origin: boolean }>(
      context,
      sql`select i.code, pr.origin_booking_id is not null as origin from problems pr join icd_codes i on i.id = pr.icd_code_id
        join users u on u.id = pr.patient_id where u.email = 'paulo.silva@saudemais.test' order by i.code`,
    );

    expect(notes).toEqual([
      { patient: 'Helena Duarte', versions: 1, addenda: 1, diagnoses: 'E11.9:confirmed,E78.0:confirmed,I10:confirmed' },
      { patient: 'Paulo Silva', versions: 1, addenda: 0, diagnoses: 'I10:confirmed' },
      { patient: 'Marcos Pereira', versions: 1, addenda: 0, diagnoses: 'J06.9:confirmed' },
      { patient: 'Paulo Silva', versions: 2, addenda: 0, diagnoses: 'E11.9:confirmed,G47.0:hypothesis' },
    ]);
    expect(linked).toEqual([
      { code: 'E11.9', origin: true },
      { code: 'G47.0', origin: true },
      { code: 'I10', origin: true },
    ]);
    expect(context.warnings).toEqual([]);
  });

  it('records clinical notes, lists and documents through the clinical services', async () => {
    const context = await demo();

    const [total] = await totals(context);
    const allergies = await rows<{ substance: string; severity: string; source: string; confirmed: boolean }>(
      context,
      sql`select substance::text, severity, source, confirmed_at is not null as confirmed from allergies order by substance`,
    );
    const statements = await rows<{ email: string; source: string }>(
      context,
      sql`select u.email, s.source from allergy_statements s join users u on u.id = s.patient_id order by u.email`,
    );
    const problems = await rows<{ code: string; status: string; verification: string }>(
      context,
      sql`select i.code, p.clinical_status as status, p.verification from problems p join icd_codes i on i.id = p.icd_code_id
        join users u on u.id = p.patient_id where u.email = ${EXAMPLE_PATIENT.email} order by i.code`,
    );
    const medications = await rows<{ name: string; status: string; source: string }>(
      context,
      sql`select m.name, m.status, m.source from medications m join users u on u.id = m.patient_id
        where u.email = ${EXAMPLE_PATIENT.email} order by m.name`,
    );
    const documents = await rows<{ kind: string; type: string | null; signed: boolean | null }>(
      context,
      sql`select d.kind, d.payload->>'type' as type,
          case when s.document_id is null then null else s.signature is not null end as signed
        from clinical_documents d left join document_signatures s on s.document_id = d.id
        order by d.kind, d.payload->>'type', signed`,
    );

    expect(total).toMatchObject({ notes: 4 });
    expect(allergies).toContainEqual({ substance: 'Dipirona', severity: 'severe', source: 'doctor', confirmed: true });
    expect(allergies).toContainEqual({ substance: 'Camarão', severity: 'moderate', source: 'patient', confirmed: false });
    expect(statements).toEqual([
      { email: 'andreia.soares@saudemais.test', source: 'patient' },
      { email: 'marcos.pereira@saudemais.test', source: 'doctor' },
    ]);
    expect(problems).toEqual([
      { code: 'J30.4', status: 'active', verification: 'confirmed' },
      { code: 'K21.9', status: 'active', verification: 'hypothesis' },
      { code: 'N39.0', status: 'resolved', verification: 'confirmed' },
    ]);
    expect(medications).toEqual([
      { name: 'Loratadina', status: 'in_use', source: 'doctor' },
      { name: 'Nitrofurantoína', status: 'stopped', source: 'doctor' },
      { name: 'Omeprazol', status: 'in_use', source: 'patient' },
    ]);
    expect(documents).toEqual([
      { kind: 'attendance_declaration', type: null, signed: null },
      { kind: 'certificate', type: null, signed: true },
      { kind: 'certificate', type: null, signed: true },
      { kind: 'prescription', type: 'antimicrobial', signed: true },
      { kind: 'prescription', type: 'simple', signed: false },
      { kind: 'prescription', type: 'simple', signed: true },
      { kind: 'prescription', type: 'special_control', signed: false },
    ]);
  });

  it('adds nothing on a second run', async () => {
    const context = await demo();
    const first = await totals(context);

    context.clock.advance(24 * HOUR);
    await context.modules.seed.service.seed({ authority });

    expect(await totals(context)).toEqual(first);
  });

  it('leaves the documents waiting for the signature simulator when no demo CA is set', async () => {
    const context = await demo(false);

    const signatures = await rows<{ pending: number; signed: number }>(
      context,
      sql`select count(*) filter (where signature is null)::int as pending, count(signature)::int as signed from document_signatures`,
    );

    expect(signatures).toEqual([{ pending: 6, signed: 0 }]);
    expect(context.warnings).toEqual([]);
  });
});

describe('seedTarget', () => {
  const url = 'postgres://user:secret@db.internal:5432/saudemais';

  it('refuses production unless SEED_ALLOW_PRODUCTION is 1', () => {
    expect(() => seedTarget('production', url, undefined)).toThrow(/SEED_ALLOW_PRODUCTION/);
    expect(seedTarget('production', url, '1')).toBe('db.internal');
  });

  it('returns only the host of the target database', () => {
    expect(seedTarget('development', url, undefined)).toBe('db.internal');
  });

  it('accepts local and private databases outside production', () => {
    const hosts = [
      'localhost',
      '127.0.0.1',
      '[::1]',
      '[fd12:3456::1]',
      'postgres',
      '10.0.0.5',
      '172.20.0.2',
      '192.168.1.9',
      'db.local',
    ];

    for (const host of hosts) {
      expect(seedTarget('development', `postgres://u:p@${host}:5432/saudemais`, undefined)).toBe(host);
    }
  });

  it('refuses a remote database outside production unless SEED_ALLOW_REMOTE is 1', () => {
    const remote = 'postgres://u:p@ep-cool-name.sa-east-1.aws.neon.tech/saudemais';

    expect(() => seedTarget('development', remote, undefined)).toThrow(/SEED_ALLOW_REMOTE/);
    for (const host of ['172.32.0.1', '[2600:1f18::1]', '10.db.example.com', '127.example.com']) {
      expect(() => seedTarget('test', `postgres://u:p@${host}/db`, undefined)).toThrow(/SEED_ALLOW_REMOTE/);
    }
    expect(seedTarget('development', remote, undefined, '1')).toBe('ep-cool-name.sa-east-1.aws.neon.tech');
    expect(seedTarget('production', remote, '1')).toBe('ep-cool-name.sa-east-1.aws.neon.tech');
  });
});
