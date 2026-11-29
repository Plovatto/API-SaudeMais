import request from 'supertest';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { DAY } from '@/lib/time.js';
import { AdminReportsRepository } from '@/modules/admin-reports/admin-reports.repository.js';
import { AdminReportsService } from '@/modules/admin-reports/admin-reports.service.js';
import { binary } from './support/binary.js';
import { setupClinic, type Clinic } from './support/doctors.js';
import { insertAppointment, insertExam, REPORT_PATIENT as PATIENT } from './support/report-bookings.js';
import { as, login } from './support/users.js';
import { EXCEL_EPOCH, workbookOf } from './support/xlsx.js';

const ADMIN = { email: 'admin@saudemais.test', password: 'admin-segura-123' };

let context: Clinic;
let admin: string;

interface Totals {
  total: number;
  pending: number;
  confirmed: number;
  awaitingRecord: number;
  completed: number;
  noShow: number;
  cancelled: number;
  expired: number;
}

type CancelledBy = Record<'patient' | 'doctor' | 'admin' | 'system', number>;

interface Report {
  period: { from: string; to: string; granularity: 'day' | 'week' };
  appointments: Totals & { lateCancellations: number; cancelledBy: CancelledBy; noShowRate: number | null };
  exams: Totals & { lateCancellations: number; cancelledBy: CancelledBy };
  series: (Totals & { start: string })[];
  topSpecialties: { id: string; name: string; total: number }[];
  topExamTypes: { id: string; name: string; total: number }[];
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

const statuses = ['pending', 'confirmed', 'awaitingRecord', 'completed', 'noShow', 'cancelled', 'expired'] as const;

const bucketSum = (totals: Totals) => sum(statuses.map((status) => totals[status]));

const zero = {
  total: 0,
  pending: 0,
  confirmed: 0,
  awaitingRecord: 0,
  completed: 0,
  noShow: 0,
  cancelled: 0,
  expired: 0,
};

const appointment = (startsAt: string, status: string, options?: Parameters<typeof insertAppointment>[3]) =>
  insertAppointment(context.db, startsAt, status, options);

const exam = (
  code: string,
  publicCode: string,
  startsAt: string,
  status: string,
  options?: Parameters<typeof insertExam>[5],
) => insertExam(context.db, code, publicCode, startsAt, status, options);

const reports = (query: Record<string, string> = {}, token = admin) =>
  request(context.app).get('/api/admin/reports').query(query).set(as(token));

const exportOf = (query: Record<string, string>, token = admin) =>
  request(context.app).get('/api/admin/reports/export').query(query).set(as(token)).buffer(true).parse(binary);

async function reportOf(query: Record<string, string> = {}) {
  const response = await reports(query).expect(200);
  return response.body as Report;
}

beforeAll(async () => {
  context = await setupClinic();
  await context.modules.users.bootstrap(ADMIN);
  admin = ((await login(context.app, ADMIN).expect(200)).body as { token: string }).token;

  await appointment('2026-11-10T02:30:00Z', 'completed');
  await appointment('2026-11-10T03:00:00Z', 'completed');
  await appointment('2026-11-12T13:00:00Z', 'no_show');
  await appointment('2026-11-12T14:00:00Z', 'completed', { doctor: 'Dra. Ana Ferreira' });
  await appointment('2026-11-15T13:00:00Z', 'pending', { doctor: 'Dra. Ana Ferreira' });
  await appointment('2026-11-16T13:00:00Z', 'expired', { doctor: 'Dra. Ana Ferreira' });
  await appointment('2026-11-18T13:00:00Z', 'cancelled', { role: 'doctor' });
  await appointment('2026-11-18T14:00:00Z', 'cancelled', { role: 'admin', doctor: 'Dra. Ana Ferreira' });
  await appointment('2026-11-18T15:00:00Z', 'cancelled', { role: 'system', doctor: 'Dra. Ana Ferreira' });
  await appointment('2026-11-20T11:00:00Z', 'confirmed');
  await appointment('2026-11-20T15:00:00Z', 'confirmed');
  await appointment('2026-11-20T16:00:00Z', 'pending', { doctor: 'Dra. Beatriz Lima' });
  await appointment('2026-11-20T17:00:00Z', 'cancelled', { role: 'patient', late: true });
  await appointment('2026-11-21T02:59:00Z', 'cancelled', { role: 'patient' });
  await appointment('2026-11-21T03:00:00Z', 'pending');
  await exam('hemograma', 'EX-AAAAA1', '2026-11-11T12:00:00Z', 'completed');
  await exam('hemograma', 'EX-AAAAA2', '2026-11-13T12:00:00Z', 'completed');
  await exam('glicemia', 'EX-AAAAA3', '2026-11-16T12:00:00Z', 'cancelled', { role: 'patient' });
  await exam('glicemia', 'EX-AAAAA4', '2026-11-19T12:00:00Z', 'confirmed');
  await exam('glicemia', 'EX-AAAAA5', '2026-11-25T12:00:00Z', 'confirmed');
}, 60_000);

describe('GET /api/admin/reports', () => {
  it('totals the bookings of the period by current status, split by kind', async () => {
    const response = await reports({ from: '2026-11-10', to: '2026-11-20' }).expect(200);
    const report = response.body as Report;

    expect(response.headers['cache-control']).toBe('no-store');
    expect(report.period).toEqual({ from: '2026-11-10', to: '2026-11-20', granularity: 'day' });
    expect(report.appointments).toEqual({
      total: 13,
      pending: 1,
      confirmed: 1,
      awaitingRecord: 1,
      completed: 2,
      noShow: 1,
      cancelled: 5,
      expired: 2,
      lateCancellations: 1,
      cancelledBy: { patient: 2, doctor: 1, admin: 1, system: 1 },
      noShowRate: 0.333,
    });
    expect(report.exams).toEqual({
      ...zero,
      total: 4,
      awaitingRecord: 1,
      completed: 2,
      cancelled: 1,
      lateCancellations: 0,
      cancelledBy: { patient: 1, doctor: 0, admin: 0, system: 0 },
    });
    for (const totals of [report.appointments, report.exams]) {
      expect(sum(Object.values(totals.cancelledBy))).toBe(totals.cancelled);
      expect(bucketSum(totals)).toBe(totals.total);
    }
  });

  it('ranks specialties and exam types by volume, breaking ties by name', async () => {
    const report = await reportOf({ from: '2026-11-10', to: '2026-11-20' });

    expect(report.topSpecialties.map(({ name, total }) => ({ name, total }))).toEqual([
      { name: 'Cardiologia', total: 7 },
      { name: 'Nutrição', total: 5 },
      { name: 'Dermatologia', total: 1 },
    ]);
    expect(report.topExamTypes.map(({ name, total }) => ({ name, total }))).toEqual([
      { name: 'Glicemia', total: 2 },
      { name: 'Hemograma', total: 2 },
    ]);
  });

  it('keeps no personal data, notes or reasons', async () => {
    const response = await reports({ from: '2026-11-10', to: '2026-11-20' }).expect(200);

    expect(response.text).not.toContain(PATIENT);
    expect(response.text).not.toContain('Motivo');
    expect(response.text).not.toContain('Dr.');
  });

  it('cuts the days at midnight in São Paulo and fills a daily series with empty days', async () => {
    const report = await reportOf({ from: '2026-11-10', to: '2026-11-20' });

    expect(report.series).toHaveLength(11);
    for (const totals of report.series) expect(bucketSum(totals)).toBe(totals.total);
    expect(report.series[0]).toEqual({ ...zero, start: '2026-11-10', total: 1, completed: 1 });
    expect(report.series[1]).toEqual({ ...zero, start: '2026-11-11', total: 1, completed: 1 });
    expect(report.series[2]).toEqual({ ...zero, start: '2026-11-12', total: 2, completed: 1, noShow: 1 });
    expect(report.series[4]).toEqual({ ...zero, start: '2026-11-14' });
    expect(report.series[10]).toEqual({
      ...zero,
      start: '2026-11-20',
      total: 5,
      pending: 1,
      confirmed: 1,
      awaitingRecord: 1,
      cancelled: 2,
    });
  });

  it('groups the series by week from the first day when the period is longer than 62 days', async () => {
    const report = await reportOf({ from: '2026-09-01', to: '2026-11-20' });

    expect(report.period.granularity).toBe('week');
    expect(report.series).toHaveLength(12);
    expect(report.series.map(({ start }) => start).slice(-3)).toEqual(['2026-11-03', '2026-11-10', '2026-11-17']);
    expect(report.series.slice(-3).map(({ total }) => total)).toEqual([1, 8, 9]);
    expect(report.series.slice(0, 9).every(({ total }) => total === 0)).toBe(true);
    expect((await reportOf({ from: '2026-09-20', to: '2026-11-20' })).period.granularity).toBe('day');
  });

  it('defaults to the last 30 days up to today, or up to the given last day', async () => {
    const report = await reportOf();

    expect(report.period).toEqual({ from: '2026-10-22', to: '2026-11-20', granularity: 'day' });
    expect(report.series).toHaveLength(30);
    expect(report.appointments.total).toBe(14);
    expect((await reportOf({ to: '2026-11-15' })).period).toEqual({
      from: '2026-10-17',
      to: '2026-11-15',
      granularity: 'day',
    });
  });

  it('answers zeros and a null no-show rate for a period without bookings', async () => {
    const report = await reportOf({ from: '2026-01-01', to: '2026-01-07' });

    expect(report.appointments).toMatchObject({ ...zero, noShowRate: null });
    expect(report.exams).toMatchObject(zero);
    expect(report.topSpecialties).toEqual([]);
    expect(report.series).toHaveLength(7);
  });

  it('accepts up to 366 days and refuses longer, reversed or malformed periods', async () => {
    await reports({ from: '2025-11-20', to: '2026-11-20' }).expect(200);

    const refused = [
      await reports({ from: '2025-11-19', to: '2026-11-20' }),
      await reports({ from: '2026-11-20', to: '2026-11-19' }),
      await reports({ from: '20/11/2026' }),
      await reports({ day: '2026-11-20' }),
    ];

    expect(refused.map(({ status }) => status)).toEqual([400, 400, 400, 400]);
    expect(refused[0]?.body).toMatchObject({
      code: 'VALIDATION_ERROR',
      fields: { to: 'Consulte no máximo 366 dias por vez.' },
    });
    expect(refused[1]?.body).toMatchObject({
      fields: { to: 'A data final precisa ser igual ou posterior à inicial.' },
    });
  });

  it('is only for admins', async () => {
    expect((await request(context.app).get('/api/admin/reports')).status).toBe(401);
    expect((await reports({}, context.patient)).status).toBe(403);
  });
});

describe('GET /api/admin/reports/export', () => {
  const period = { from: '2026-11-10', to: '2026-11-20' };

  it('reads the clock once so the report and the insights share one period', async () => {
    const repository = new AdminReportsRepository(context.db);
    const report = vi.spyOn(repository, 'report');
    const insights = vi.spyOn(repository, 'insights');
    let current = context.clock.now().getTime();
    const drifting = {
      now: () => {
        current += DAY;
        return new Date(current);
      },
    };

    await new AdminReportsService(repository, context.modules.freeText, drifting).export({ format: 'xlsx' }, 'pt');

    expect(report.mock.calls[0]?.[0]).toEqual(insights.mock.calls[0]?.[0]);
    expect(report.mock.calls[0]?.[2]).toEqual(insights.mock.calls[0]?.[2]);
  });

  it('downloads the report of the period as a pdf attachment', async () => {
    const response = await exportOf({ ...period, format: 'pdf' }).expect(200);

    expect(response.headers['content-type']).toBe('application/pdf');
    expect(response.headers['content-disposition']).toBe('attachment; filename=relatorio_2026-11-10_a_2026-11-20.pdf');
    expect(response.headers['cache-control']).toBe('no-store');
    expect((response.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('prints both files for a period without bookings', async () => {
    const pdf = await exportOf({ from: '2026-01-01', to: '2026-01-07', format: 'pdf' }).expect(200);
    const xlsx = await exportOf({ from: '2026-01-01', to: '2026-01-07', format: 'xlsx' }).expect(200);

    expect(pdf.headers['content-disposition']).toBe('attachment; filename=relatorio_2026-01-01_a_2026-01-07.pdf');
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    const specialties = workbookOf(xlsx.body as Buffer).section('Especialidades mais procuradas');
    expect(specialties).toEqual({ header: ['Especialidade', 'Agendamentos'], rows: [], total: undefined });
  });

  it('downloads a spreadsheet with the same numbers as the report', async () => {
    const response = await exportOf({ ...period, format: 'xlsx' }).expect(200);
    const report = await reportOf(period);
    const workbook = workbookOf(response.body as Buffer);
    const sheet = workbook.sheet(1);
    const summary = workbook.section('Resumo');
    expect(response.headers['content-type']).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(response.headers['content-disposition']).toBe('attachment; filename=relatorio_2026-11-10_a_2026-11-20.xlsx');
    expect(workbook.names).toEqual(['Relatório']);
    expect(sheet[1]?.slice(0, 2)).toEqual(['Período', '10/11/2026 a 20/11/2026']);
    expect(summary.header).toEqual(['Indicador', 'Consultas', 'Exames']);
    expect(summary.total).toBeUndefined();
    expect(summary.rows).toEqual(
      (
        [
          ['Total', ({ total }) => total],
          ['A confirmar', ({ pending }) => pending],
          ['Confirmados', ({ confirmed }) => confirmed],
          ['Aguardando registro', ({ awaitingRecord }) => awaitingRecord],
          ['Realizados', ({ completed }) => completed],
          ['Faltas', ({ noShow }) => noShow],
          ['Taxa de faltas', (totals) => ('noShowRate' in totals ? totals.noShowRate : null)],
          ['Expirados', ({ expired }) => expired],
          ['Cancelados', ({ cancelled }) => cancelled],
          ['Cancelamentos tardios', ({ lateCancellations }) => lateCancellations],
          ['Cancelados pelo paciente', ({ cancelledBy }) => cancelledBy.patient],
          ['Cancelados pelo médico', ({ cancelledBy }) => cancelledBy.doctor],
          ['Cancelados por administrador', ({ cancelledBy }) => cancelledBy.admin],
          ['Cancelados pelo sistema', ({ cancelledBy }) => cancelledBy.system],
        ] satisfies [string, (totals: Report['appointments'] | Report['exams']) => number | null][]
      ).map(([label, value]) => [label, value(report.appointments) ?? '—', value(report.exams) ?? '—']),
    );
    const series = workbook.section('Agendamentos por dia');
    expect(series.rows).toEqual(
      report.series.map((bucket) => [
        Date.parse(`${bucket.start}T00:00:00Z`) / DAY + EXCEL_EPOCH,
        bucket.total,
        bucket.completed,
        bucket.noShow,
        bucket.cancelled,
        bucket.confirmed,
        bucket.pending,
        bucket.awaitingRecord,
        bucket.expired,
      ]),
    );
    expect(series.total).toEqual(['Total', ...series.rows.reduce<number[]>((sums, [, ...values]) => values.map((value, index) => (sums[index] ?? 0) + Number(value)), [])]);
    expect(workbook.section('Especialidades mais procuradas').rows).toEqual(report.topSpecialties.map(({ name, total }) => [name, total]));
    expect(workbook.section('Exames mais procurados').rows).toEqual(report.topExamTypes.map(({ name, total }) => [name, total]));
    expect(workbook.text).not.toContain(PATIENT);
  });

  it('writes the files in the language of the request, with its date and number formats', async () => {
    const xlsx = await exportOf({ ...period, format: 'xlsx' }).set('Accept-Language', 'en-US,en;q=0.9').expect(200);
    const pdf = await exportOf({ ...period, format: 'pdf' }).set('Accept-Language', 'en').expect(200);
    const workbook = workbookOf(xlsx.body as Buffer);
    const sheet = workbook.sheet(1);

    expect(xlsx.headers['content-disposition']).toBe('attachment; filename=report_2026-11-10_to_2026-11-20.xlsx');
    expect(pdf.headers['content-disposition']).toBe('attachment; filename=report_2026-11-10_to_2026-11-20.pdf');
    expect(xlsx.headers['content-language']).toBe('en');
    expect(workbook.names).toEqual(['Report']);
    expect(sheet[0]?.[0]).toBe('Bookings report');
    expect(sheet[1]?.slice(0, 2)).toEqual(['Period', '11/10/2026 to 11/20/2026']);
    expect(sheet[2]?.[0]).toBe('Generated on');
    expect(sheet[2]?.[1]).toMatch(/^\d{2}\/\d{2}\/\d{4}, \d{1,2}:\d{2} [AP]M$/);
    expect(workbook.section('Summary').header).toEqual(['Indicator', 'Appointments', 'Exams']);
    expect(workbook.section('Summary').rows.map(([label]) => label)).toContain('No-show rate');
    expect(workbook.section('Bookings per day').header.slice(0, 3)).toEqual(['Day', 'Total', 'Completed']);
    expect(workbook.section('Most requested specialties').header).toEqual(['Specialty', 'Bookings']);
    expect(workbook.section('Bookings by unit').total?.[0]).toBe('Total');
    expect(workbook.text).toContain('mm/dd/yyyy');
    expect(workbook.text).not.toContain('Relatório');
  });

  it('refuses the same periods as the report and a missing or unknown format', async () => {
    const refused = [
      await exportOf({ from: '2025-11-19', to: '2026-11-20', format: 'pdf' }),
      await exportOf(period),
      await exportOf({ ...period, format: 'csv' }),
    ];

    expect(refused.map(({ status }) => status)).toEqual([400, 400, 400]);
    const [longer, missing, unknown] = refused.map(
      ({ body }) => JSON.parse((body as Buffer).toString()) as { code: string; fields: Record<string, string> },
    );
    expect(longer?.fields).toEqual({ to: 'Consulte no máximo 366 dias por vez.' });
    expect(Object.keys(missing?.fields ?? {})).toEqual(['format']);
    expect(unknown?.code).toBe('VALIDATION_ERROR');
  });

  it('is only for admins', async () => {
    expect((await request(context.app).get('/api/admin/reports/export').query({ format: 'pdf' })).status).toBe(401);
    expect((await exportOf({ format: 'pdf' }, context.patient)).status).toBe(403);
  });
});
