import { sql } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createDoctor, setupClinic, type Clinic } from './support/doctors.js';
import { insertAppointment } from './support/report-bookings.js';
import { anyText, as, createAdmin, createPatient, HOUR, login, registration } from './support/users.js';

const DAY = 24 * HOUR;
const MISSING = '00000000-0000-7000-8000-000000000000';

interface Announcement {
  id: string;
  audienceRoles: string[];
  audienceUnitIds: string[];
  audienceSpecialtyIds: string[];
  seenCount: number;
  dismissedCount: number;
}

let context: Clinic;
let admin: string;
let central: string;
let south: string;
let cardiology: string;
let dermatology: string;

const iso = (offset: number) => new Date(context.clock.now().getTime() + offset).toISOString();

const call = (method: 'get' | 'post' | 'patch' | 'put' | 'delete', path: string, token: string, body?: object) => {
  const pending = request(context.app)[method](path).set(as(token));
  return body ? pending.send(body) : pending;
};

const create = async (body: object) =>
  (
    await call('post', '/api/admin/announcements', admin, {
      title: 'Aviso',
      body: 'Texto do aviso.',
      audienceRoles: ['patient'],
      ...body,
    }).expect(201)
  ).body as Announcement;

const visibleIds = async (token: string, role = 'patient') =>
  ((await call('get', `/api/announcements?role=${role}`, token).expect(200)).body as { items: { id: string }[] }).items.map(
    ({ id }) => id,
  );

const reach = async (body: object) =>
  ((await call('post', '/api/admin/announcements/reach', admin, body).expect(200)).body as { users: number | null }).users;

const listed = async (id: string) => {
  const page = (await call('get', '/api/admin/announcements?pageSize=50', admin).expect(200)).body as {
    items: Announcement[];
  };
  return page.items.find((item) => item.id === id);
};

const idOf = async (table: 'units' | 'specialties', name: string) =>
  (await context.db.execute<{ id: string }>(sql`select id from ${sql.identifier(table)} where name = ${name}`)).rows[0]
    ?.id ?? '';

const clear = () => context.db.execute(sql`delete from announcements`);

let patients = 0;

async function patientWith(startsAt: string | null, status = 'completed', doctor = 'Dr. Carlos Mendes') {
  patients += 1;
  const email = `publico.${patients}@email.com`;
  const token = await createPatient(context, email);
  if (startsAt) {
    await insertAppointment(context.db, startsAt, status, {
      email,
      doctor,
      ...(status === 'cancelled' && { role: 'patient' as const }),
    });
  }
  return token;
}

beforeAll(async () => {
  context = await setupClinic();
  admin = await createAdmin(context, 'admin.publico@saudemais.test');
  central = await idOf('units', 'Unidade Central');
  south = await idOf('units', 'Unidade Sul');
  cardiology = await idOf('specialties', 'Cardiologia');
  dermatology = await idOf('specialties', 'Dermatologia');
}, 60_000);

describe('announcement audience', () => {
  it('saves units and specialties, replaces them on update and audits the change', async () => {
    const created = await create({ audienceUnitIds: [central], audienceSpecialtyIds: [cardiology, dermatology] });

    expect(created).toMatchObject({
      audienceUnitIds: [central],
      audienceSpecialtyIds: [cardiology, dermatology].sort(),
      seenCount: 0,
      dismissedCount: 0,
    });

    const updated = (
      await call('patch', `/api/admin/announcements/${created.id}`, admin, { audienceUnitIds: [] }).expect(200)
    ).body as Announcement;

    expect(updated).toMatchObject({ audienceUnitIds: [], audienceSpecialtyIds: [cardiology, dermatology].sort() });
    const [audit] = (
      await context.db.execute<{ metadata: unknown }>(
        sql`select metadata from audit_logs where action = 'announcement.updated' and entity_id = ${created.id}`,
      )
    ).rows;
    expect(audit?.metadata).toEqual({ fields: ['audienceUnitIds'] });
  });

  it.each([
    ['an unknown unit', { audienceUnitIds: [MISSING] }, 'audienceUnitIds'],
    ['an unknown specialty', { audienceSpecialtyIds: [MISSING] }, 'audienceSpecialtyIds'],
    ['a repeated unit', { audienceUnitIds: [MISSING, MISSING] }, 'audienceUnitIds'],
    ['an invalid id', { audienceSpecialtyIds: ['abc'] }, 'audienceSpecialtyIds.0'],
    ['too many units', { audienceUnitIds: Array.from({ length: 51 }, () => MISSING) }, 'audienceUnitIds'],
    ['targets for administrators only', { audienceRoles: ['admin'], audienceUnitIds: [MISSING] }, 'audienceRoles'],
  ])('refuses %s', async (_name, body, field) => {
    const response = await call('post', '/api/admin/announcements', admin, {
      title: 'Aviso',
      body: 'Texto.',
      audienceRoles: ['patient'],
      ...body,
    });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_ERROR', fields: { [field]: anyText } });
  });

  it('accepts only active units for new targets but keeps a target that became inactive', async () => {
    const created = await create({ audienceUnitIds: [central] });
    await context.db.execute(sql`update units set is_active = false where id = ${central}`);
    try {
      const refused = await call('post', '/api/admin/announcements', admin, {
        title: 'Aviso',
        body: 'Texto.',
        audienceRoles: ['patient'],
        audienceUnitIds: [central],
      });
      expect(refused.status).toBe(400);
      expect(refused.body).toMatchObject({ fields: { audienceUnitIds: 'Escolha unidades ativas.' } });

      await call('patch', `/api/admin/announcements/${created.id}`, admin, {
        audienceUnitIds: [central, south],
      }).expect(200);
    } finally {
      await context.db.execute(sql`update units set is_active = true where id = ${central}`);
    }
  });

  it('refuses an update that leaves targets on an administrators-only audience', async () => {
    const created = await create({ audienceUnitIds: [central] });

    const response = await call('patch', `/api/admin/announcements/${created.id}`, admin, { audienceRoles: ['admin'] });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ fields: { audienceRoles: anyText } });
  });

  it('shows patients only announcements for units and specialties of their recent or upcoming bookings', async () => {
    await clear();
    const everyone = await create({});
    const atCentral = await create({ audienceUnitIds: [central] });
    const atSouth = await create({ audienceUnitIds: [south] });
    const inCardiology = await create({ audienceSpecialtyIds: [cardiology] });
    const centralDermatology = await create({ audienceUnitIds: [central], audienceSpecialtyIds: [dermatology] });

    const recent = await patientWith(iso(-30 * DAY));
    const upcoming = await patientWith(iso(2 * DAY), 'pending');
    const old = await patientWith(iso(-400 * DAY));
    const cancelled = await patientWith(iso(2 * DAY), 'cancelled');
    const southPatient = await patientWith(iso(-DAY), 'completed', 'Dra. Beatriz Lima');
    const noBookings = await patientWith(null);

    const targeted = [atCentral.id, inCardiology.id].sort();
    expect((await visibleIds(recent)).sort()).toEqual([everyone.id, ...targeted].sort());
    expect((await visibleIds(upcoming)).sort()).toEqual([everyone.id, ...targeted].sort());
    expect(await visibleIds(old)).toEqual([everyone.id]);
    expect(await visibleIds(cancelled)).toEqual([everyone.id]);
    expect(await visibleIds(noBookings)).toEqual([everyone.id]);
    expect((await visibleIds(southPatient)).sort()).toEqual([everyone.id, atSouth.id].sort());
    expect(await visibleIds(southPatient)).not.toContain(centralDermatology.id);
  });

  it('shows doctors announcements for their unit and specialty, and administrators everything for them', async () => {
    await clear();
    const { token: doctor } = await createDoctor(context, 'medico.publico@saudemais.test', 'Dr. Público Alvo', '55501');
    const mine = await create({ audienceRoles: ['doctor', 'admin'], audienceUnitIds: [central], audienceSpecialtyIds: [cardiology] });
    const other = await create({ audienceRoles: ['doctor', 'admin'], audienceUnitIds: [south] });

    expect(await visibleIds(doctor, 'doctor')).toEqual([mine.id]);
    expect((await visibleIds(admin, 'admin')).sort()).toEqual([mine.id, other.id].sort());
  });

  it('reaches doctors through any of their specialties', async () => {
    await clear();
    const { token, doctor } = await createDoctor(context, 'medico.duplo@saudemais.test', 'Dr. Duas Áreas', '55502');
    const before = await create({ audienceRoles: ['doctor'], audienceSpecialtyIds: [dermatology] });
    const hiddenBefore = await visibleIds(token, 'doctor');
    await context.db.execute(sql`
      insert into doctor_specialties (doctor_id, specialty_id, council, position)
      values (${doctor.id}, ${dermatology}, 'CRM', 1)
    `);

    expect(hiddenBefore).not.toContain(before.id);
    expect(await visibleIds(token, 'doctor')).toContain(before.id);
  });

  it('estimates the reach of a draft audience without counting a person twice', async () => {
    const psychology = await idOf('specialties', 'Psicologia');
    const inPsychology = () => reach({ audienceRoles: ['patient'], audienceSpecialtyIds: [psychology] });
    expect(await inPsychology()).toBe(0);
    await patientWith(iso(-DAY), 'completed', 'Dr. Rafael Costa');
    await patientWith(iso(-DAY), 'cancelled', 'Dr. Rafael Costa');
    expect(await inPsychology()).toBeNull();
    await Promise.all(Array.from({ length: 4 }, (_, index) => patientWith(iso(DAY + index * HOUR), 'pending', 'Dr. Rafael Costa')));
    expect(await inPsychology()).toBe(5);

    const [counts] = (
      await context.db.execute<{ everyone: number; south_doctors: number }>(sql`
        select
          (select count(distinct u.id)::int from users u join user_roles r on r.user_id = u.id where u.deactivated_at is null) as everyone,
          (select count(*)::int from doctor_profiles p join user_roles r on r.user_id = p.user_id and r.role = 'doctor'
            where p.unit_id = ${south}) as south_doctors
      `)
    ).rows;
    expect(await reach({ audienceRoles: ['patient', 'doctor', 'admin'] })).toBe(counts?.everyone);
    expect(await reach({ audienceRoles: ['doctor'], audienceUnitIds: [south] })).toBe(counts?.south_doctors);
    expect((await call('post', '/api/admin/announcements/reach', admin, { audienceRoles: [] })).status).toBe(400);
    expect((await call('post', '/api/admin/announcements/reach', await patientWith(null), { audienceRoles: ['patient'] })).status).toBe(
      403,
    );
  });
});

describe('announcement dismissals and reach metrics', () => {
  it('hides a dismissed announcement on every device and counts views and dismissals once', async () => {
    await clear();
    const announcement = await create({});
    const patient = await patientWith(null);
    const otherDevice = (
      (await login(context.app, { email: `publico.${patients}@email.com`, password: registration().password }).expect(200))
        .body as { token: string }
    ).token;

    expect(await visibleIds(patient)).toEqual([announcement.id]);
    expect(await visibleIds(patient)).toEqual([announcement.id]);
    expect(await listed(announcement.id)).toMatchObject({ seenCount: 1, dismissedCount: 0 });

    await call('put', `/api/announcements/${announcement.id}/dismissal`, patient).expect(204);
    await call('put', `/api/announcements/${announcement.id}/dismissal`, patient).expect(204);

    expect(await visibleIds(otherDevice)).toEqual([]);
    expect(await listed(announcement.id)).toMatchObject({ seenCount: 1, dismissedCount: 1 });
  });

  it('hides small view and dismissal counts of announcements narrowed to patients of a unit or specialty', async () => {
    await clear();
    const targeted = await create({ audienceUnitIds: [central] });
    const patient = await patientWith(iso(-DAY));

    await call('put', `/api/announcements/${targeted.id}/dismissal`, patient).expect(204);

    expect(await listed(targeted.id)).toMatchObject({ seenCount: null, dismissedCount: null });
  });

  it('counts a dismissal as a view even when the list was never loaded', async () => {
    await clear();
    const announcement = await create({});
    const patient = await patientWith(null);

    await call('put', `/api/announcements/${announcement.id}/dismissal`, patient).expect(204);

    expect(await listed(announcement.id)).toMatchObject({ seenCount: 1, dismissedCount: 1 });
  });

  it('refuses to dismiss what the account cannot see', async () => {
    await clear();
    const forDoctors = await create({ audienceRoles: ['doctor'] });
    const elsewhere = await create({ audienceUnitIds: [south] });
    const scheduled = await create({ startsAt: iso(HOUR) });
    const patient = await patientWith(null);

    for (const id of [forDoctors.id, elsewhere.id, scheduled.id, MISSING]) {
      const response = await call('put', `/api/announcements/${id}/dismissal`, patient);
      expect(response.status).toBe(404);
    }
    expect((await call('put', '/api/announcements/abc/dismissal', patient)).status).toBe(400);
    await request(context.app).put(`/api/announcements/${forDoctors.id}/dismissal`).expect(401);
  });

  it('keeps receipts unique per person and removes them with the announcement', async () => {
    await clear();
    const announcement = await create({});
    const patient = await patientWith(null);
    await call('put', `/api/announcements/${announcement.id}/dismissal`, patient).expect(204);
    const userId = (
      await context.db.execute<{ user_id: string }>(sql`select user_id from announcement_dismissals limit 1`)
    ).rows[0]?.user_id;

    await expect(
      context.db.execute(
        sql`insert into announcement_dismissals (user_id, announcement_id) values (${userId}, ${announcement.id})`,
      ),
    ).rejects.toMatchObject({ cause: { constraint: 'announcement_dismissals_pkey' } });

    await call('delete', `/api/admin/announcements/${announcement.id}`, admin).expect(204);
    const left = await context.db.execute(sql`select 1 from announcement_views union all select 1 from announcement_dismissals`);
    expect(left.rows).toEqual([]);
  });
});
