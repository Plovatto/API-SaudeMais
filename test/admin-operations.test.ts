import { sql } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { setupClinic, type Clinic } from './support/doctors.js';
import { insertAppointment } from './support/report-bookings.js';
import { binary } from './support/binary.js';
import { as, createAdmin } from './support/users.js';
import { workbookOf } from './support/xlsx.js';

const ANA = 'Dra. Ana Ferreira';
const PERIOD = { from: '2026-11-09', to: '2026-11-22' };

interface Row {
  id: string;
  name: string;
  offered: number;
  booked: number;
  occupancy: number | null;
  completed: number;
  noShow: number;
  noShowRate: number | null;
  lateCancellations: number;
  average: number | null;
  ratings: number;
  distribution: number[];
  topTags: { tag: string; total: number }[];
}

interface Operations {
  doctors: Row[];
  units: Row[];
  leadTime: { kind: string; bookings: number; averageHours: number | null }[];
  satisfaction: Omit<Row, 'id' | 'name' | 'offered' | 'booked' | 'occupancy' | 'completed' | 'noShow' | 'noShowRate' | 'lateCancellations'>;
  comments: Record<string, unknown>[];
}

let context: Clinic;
let admin: string;
let anaId: string;

const operations = (query: Record<string, string>, token = admin) =>
  request(context.app).get('/api/admin/reports/operations').query(query).set(as(token));

async function appointment(startsAt: string, status: string, createdAt: string, late = false) {
  await insertAppointment(context.db, startsAt, status, {
    doctor: ANA,
    createdAt,
    ...(status === 'cancelled' && { role: 'patient' as const, late }),
  });
}

async function rate(startsAt: string, score: number, tags: string[], comment: string | null) {
  await context.db.execute(sql`
    insert into visit_ratings (booking_id, score, tags, comment, comment_source_locale, created_at)
    select id, ${score}, ${`{${tags.join(',')}}`}::text[], ${comment}::text, case when ${comment}::text is null then null else 'pt' end,
      starts_at + interval '1 day'
    from bookings where doctor_id = ${anaId} and starts_at = ${startsAt}::timestamptz
  `);
}

beforeAll(async () => {
  context = await setupClinic();
  admin = await createAdmin(context, 'admin.operacao@email.com');
  const rows = await context.db.execute<{ id: string }>(sql`select id from users where full_name = ${ANA}`);
  anaId = rows.rows[0]?.id ?? '';
  await context.db.execute(sql`update doctor_profiles set appointment_duration_min = 30 where user_id = ${anaId}`);
  await context.db.execute(sql`
    update unit_hours set open_min = 450 where weekday = 1
      and unit_id = (select unit_id from doctor_profiles where user_id = ${anaId})
  `);
  await context.db.execute(sql`delete from doctor_schedule_ranges where doctor_id = ${anaId}`);
  await context.db.execute(sql`update doctor_schedule_days set is_active = (weekday = 1) where doctor_id = ${anaId}`);
  await context.db.execute(sql`
    insert into doctor_schedule_ranges (doctor_id, weekday, start_min, end_min) values (${anaId}, 1, 420, 720)
  `);
  await context.db.execute(sql`insert into doctor_time_off (doctor_id, date) values (${anaId}, '2026-11-16')`);

  await appointment('2026-11-09T13:00:00Z', 'completed', '2026-11-07T13:00:00Z');
  await appointment('2026-11-09T14:00:00Z', 'completed', '2026-11-08T14:00:00Z');
  await appointment('2026-11-09T15:00:00Z', 'no_show', '2026-11-09T03:00:00Z');
  await appointment('2026-11-09T16:00:00Z', 'confirmed', '2026-11-08T16:00:00Z');
  await appointment('2026-11-16T13:00:00Z', 'cancelled', '2026-11-15T13:00:00Z', true);
  await appointment('2026-11-21T13:00:00Z', 'pending', '2026-11-20T13:00:00Z');
  await appointment('2026-11-30T13:00:00Z', 'confirmed', '2026-11-20T13:00:00Z');
  await rate('2026-11-09T13:00:00Z', 5, ['punctuality', 'attention'], 'Excelente atendimento.');
  await rate('2026-11-09T14:00:00Z', 3, ['punctuality'], null);
}, 60_000);

describe('GET /api/admin/reports/operations', () => {
  it('reports occupancy, no-shows, late cancellations and satisfaction per doctor', async () => {
    const response = await operations(PERIOD).expect(200);
    const body = response.body as Operations;

    expect(response.headers['cache-control']).toBe('no-store');
    expect(body.doctors.find((row) => row.id === anaId)).toEqual({
      id: anaId,
      name: ANA,
      offered: 9,
      booked: 5,
      occupancy: 0.556,
      completed: 2,
      noShow: 1,
      noShowRate: 0.333,
      awaitingRecord: 1,
      lateCancellations: 1,
      average: 4,
      ratings: 2,
      distribution: [0, 0, 1, 0, 1],
      topTags: [
        { tag: 'punctuality', total: 2 },
        { tag: 'attention', total: 1 },
      ],
    });
    expect(body.satisfaction).toEqual({
      average: 4,
      ratings: 2,
      distribution: [0, 0, 1, 0, 1],
      topTags: [
        { tag: 'punctuality', total: 2 },
        { tag: 'attention', total: 1 },
      ],
    });
  });

  it('adds the doctors of each unit and keeps totals consistent with the dashboard', async () => {
    const body = (await operations(PERIOD).expect(200)).body as Operations;
    const insights = (
      await request(context.app).get('/api/admin/reports/insights').query(PERIOD).set(as(admin)).expect(200)
    ).body as {
      occupancy: { offered: number; booked: number; occupancy: number | null };
      satisfaction: { average: number | null; ratings: number; series: { start: string; average: number | null; ratings: number }[] };
    };
    const sum = (rows: Row[], key: 'offered' | 'booked') => rows.reduce((total, row) => total + row[key], 0);
    const unit = body.units.find((row) => row.ratings > 0);

    expect(sum(body.units, 'offered')).toBe(sum(body.doctors, 'offered'));
    expect(insights.occupancy).toEqual({
      offered: sum(body.doctors, 'offered'),
      booked: 5,
      occupancy: Math.round((5 / sum(body.doctors, 'offered')) * 1000) / 1000,
    });
    expect(unit).toMatchObject({ booked: 5, completed: 2, noShow: 1, awaitingRecord: 1, lateCancellations: 1, average: 4, ratings: 2 });
    expect(body.doctors.map((row) => row.occupancy)).toEqual(
      [...body.doctors.map((row) => row.occupancy)].sort((a, b) => (b ?? -1) - (a ?? -1)),
    );
    expect(insights.satisfaction.average).toBe(4);
    expect(insights.satisfaction.ratings).toBe(2);
    expect(insights.satisfaction.series).toHaveLength(14);
    expect(insights.satisfaction.series[0]).toEqual({ start: '2026-11-09', average: 4, ratings: 2 });
    expect(insights.satisfaction.series[1]).toEqual({ start: '2026-11-10', average: null, ratings: 0 });
  });

  it('averages the lead time per kind and lists comments without the patient', async () => {
    const body = (await operations(PERIOD).expect(200)).body as Operations;

    expect(body.leadTime).toEqual([
      { kind: 'appointment', bookings: 6, averageHours: 26 },
      { kind: 'exam', bookings: 0, averageHours: null },
    ]);
    expect(body.comments).toEqual([
      {
        kind: 'appointment',
        doctor: ANA,
        unit: expect.any(String) as string,
        visitedIn: '2026-11',
        score: 5,
        comment: 'Excelente atendimento.',
      },
    ]);
    expect(JSON.stringify(body)).not.toContain('ana.silva');
  });

  it('keeps the offered slots but no ratings outside the rated period and is closed to non-admins', async () => {
    const body = (await operations({ from: '2026-12-01', to: '2026-12-07' }).expect(200)).body as Operations;
    const ana = body.doctors.find((row) => row.id === anaId);

    expect(ana).toMatchObject({ offered: 9, booked: 0, occupancy: 0, average: null, ratings: 0, topTags: [] });
    expect(body.comments).toEqual([]);
    expect(body.satisfaction).toEqual({ average: null, ratings: 0, distribution: [0, 0, 0, 0, 0], topTags: [] });
    await operations(PERIOD, context.patient).expect(403);
  });

  it('offers no slots on days the unit is closed', async () => {
    await context.db.execute(sql`
      insert into unit_closures (unit_id, starts_on, ends_on, kind, reason)
      values (null, '2026-11-09', '2026-11-09', 'holiday', 'Holiday')
    `);
    try {
      const body = (await operations(PERIOD).expect(200)).body as Operations;
      expect(body.doctors.find((row) => row.id === anaId)).toMatchObject({ offered: 0, booked: 5, occupancy: null });
    } finally {
      await context.db.execute(sql`delete from unit_closures where starts_on = '2026-11-09'`);
    }
  });

  it('offers no slots for deactivated doctors', async () => {
    await context.db.execute(sql`update users set deactivated_at = now() where id = ${anaId}`);
    try {
      const body = (await operations(PERIOD).expect(200)).body as Operations;
      expect(body.doctors.find((row) => row.id === anaId)).toMatchObject({ offered: 0, booked: 5, occupancy: null });
    } finally {
      await context.db.execute(sql`update users set deactivated_at = null where id = ${anaId}`);
    }
  });
});

describe('GET /api/admin/reports/export with operations', () => {
  const exportOf = (format: string, language = 'pt') =>
    request(context.app)
      .get('/api/admin/reports/export')
      .query({ ...PERIOD, format })
      .set(as(admin))
      .set('Accept-Language', language)
      .buffer(true)
      .parse(binary);

  it('adds occupancy, lead time, satisfaction and comments to the spreadsheet', async () => {
    const workbook = workbookOf((await exportOf('xlsx').expect(200)).body as Buffer);
    const occupancy = workbook.section('Ocupação e faltas por médico');
    const satisfaction = workbook.section('Satisfação por médico');

    expect(occupancy.header).toEqual([
      'Médico',
      'Vagas',
      'Marcadas',
      'Ocupação',
      'Realizados',
      'Faltas',
      'Taxa de faltas',
      'Aguardando registro',
      'Cancelamentos tardios',
    ]);
    expect(occupancy.rows.find((row) => row[0] === ANA)).toEqual([ANA, 9, 5, 0.556, 2, 1, 0.333, 1, 1]);
    expect(workbook.section('Antecedência média por tipo').rows).toEqual([
      ['Consultas', 6, 26],
      ['Exames', 0, '—'],
    ]);
    expect(satisfaction.rows).toEqual([[ANA, 2, 4, 0, 0, 1, 0, 1, 'Pontualidade, Atenção']]);
    expect(workbook.section('Comentários mais recentes')).toMatchObject({
      header: ['Mês do atendimento', 'Médico', 'Unidade', 'Nota', 'Comentário'],
      rows: [['11/2026', ANA, expect.any(String), 5, 'Excelente atendimento.']],
    });
  });

  it('localizes the new sections in English and renders the pdf', async () => {
    const workbook = workbookOf((await exportOf('xlsx', 'en').expect(200)).body as Buffer);
    const pdf = await exportOf('pdf', 'en').expect(200);

    expect(workbook.section('Satisfaction by doctor').rows).toEqual([[ANA, 2, 4, 0, 0, 1, 0, 1, 'Punctuality, Attention']]);
    expect(workbook.section('Latest comments').rows[0]?.[0]).toBe('11/2026');
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
  });
});
