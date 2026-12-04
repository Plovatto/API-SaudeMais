import { beforeEach, describe, expect, it } from 'vitest';
import { assistantCardSchema } from '@/modules/assistant/assistant.cards.js';
import { untrusted } from '@/modules/assistant/assistant.untrusted.js';
import { ToolRegistry, type ToolContext, type ToolOutcome } from '@/modules/assistant/assistant.tools.js';
import { registerReportTools } from '@/modules/assistant/reports/reports.tools.js';
import { FixtureSource } from './support/reports-data.js';

const NOW = new Date('2026-11-20T12:00:00.000Z');
const context: ToolContext = { userId: 'admin-id', role: 'admin', mode: 'reports', locale: 'pt', now: NOW };

const thisWeek = { from: '2026-11-16', to: '2026-11-20' };
const lastWeek = { from: '2026-11-11', to: '2026-11-15' };
const october = { from: '2026-10-01', to: '2026-10-31' };

let source: FixtureSource;
let tools: ToolRegistry;

beforeEach(() => {
  source = new FixtureSource()
    .set(thisWeek, {
      appointments: { total: 30, completed: 20, cancelled: 6, noShow: 2 },
      exams: { total: 10, completed: 8, cancelled: 0 },
      daily: [{ total: 8, completed: 5, cancelled: 1 }, { total: 12, completed: 9, cancelled: 2 }],
      doctors: [
        { id: 'd1', name: 'Dra. Ana', total: 18, completed: 12, cancelled: 2, noShowRate: 0.1, occupancy: 0.8, average: 4.8 },
        { id: 'd2', name: 'Dr. Bruno', total: 12, completed: 8, cancelled: 4, noShowRate: 0.2, occupancy: 0.5, average: 4.1 },
      ],
      heatmap: [
        { weekday: 1, hour: 9, total: 6 },
        { weekday: 3, hour: 14, total: 9 },
        { weekday: 1, hour: 10, total: 5 },
      ],
    })
    .set(lastWeek, {
      appointments: { total: 25, completed: 15, cancelled: 5, noShow: 1 },
      daily: [{ total: 4, completed: 3, cancelled: 0 }],
      doctors: [{ id: 'd1', name: 'Dra. Ana', total: 15, completed: 10, cancelled: 3, noShowRate: 0.05, occupancy: 0.7, average: 4.6 }],
    });
  tools = registerReportTools(new ToolRegistry(), source);
});

async function call(name: string, args: Record<string, unknown>, ctx: ToolContext = context): Promise<ToolOutcome> {
  const [outcome] = await tools.runRound([{ id: 'call-1', name, args }], ctx);
  if (!outcome) throw new Error('Expected a tool outcome');
  const { call: _call, ...rest } = outcome;
  return rest;
}

const expectValidCards = (outcome: ToolOutcome) => {
  for (const card of outcome.cards ?? []) expect(() => assistantCardSchema.parse(card)).not.toThrow();
};

describe('reports tools access', () => {
  it('are only offered to admins in the reports mode', async () => {
    const names = (role: ToolContext['role'], mode: ToolContext['mode']) =>
      tools.declarationsFor(role, mode).map(({ name }) => name);
    expect(names('admin', 'reports')).toEqual(['compare_metric', 'breakdown', 'rank', 'peak_demand', 'overview']);
    expect(names('admin', 'help')).toEqual([]);
    expect(names('doctor', 'reports')).toEqual([]);
    expect((await call('overview', thisWeek, { ...context, role: 'doctor' })).response).toEqual({ error: 'unknown_tool' });
    expect((await call('overview', thisWeek, { ...context, mode: 'help' })).response).toEqual({ error: 'unknown_tool' });
  });
});

describe('compare_metric', () => {
  it('compares with the preceding period of equal length and shows a metric card and the apply button', async () => {
    const outcome = await call('compare_metric', { metric: 'appointments_total', current: thisWeek });

    expect(source.loads).toEqual([thisWeek, lastWeek]);
    expect(outcome.response).toEqual({
      metric: 'appointments_total',
      format: 'count',
      better: 'up',
      current: { ...thisWeek, value: 30 },
      previous: { ...lastWeek, value: 25 },
      delta: { absolute: 5, percent: 20 },
    });
    expect(outcome.cards).toEqual([
      {
        type: 'metric',
        title: 'Consultas',
        format: 'count',
        value: 30,
        current: thisWeek,
        previous: { ...lastWeek, value: 25 },
        delta: { absolute: 5, percent: 20 },
        better: 'up',
      },
      { type: 'buttons', buttons: [{ label: 'Aplicar na página', action: { type: 'apply-period', ...thisWeek } }] },
    ]);
    expectValidCards(outcome);
  });

  it('overlays both periods in a line chart when the metric has a series', async () => {
    const outcome = await call('compare_metric', { metric: 'bookings_total', current: thisWeek, previous: lastWeek });

    const chart = outcome.cards?.find((card) => card.type === 'chart');
    const days = ['16/11/2026', '17/11/2026', '18/11/2026', '19/11/2026', '20/11/2026'];
    const pointsOf = (values: number[]) => values.map((value, index) => ({ label: days[index], value }));
    expect(chart).toMatchObject({
      kind: 'line',
      format: 'count',
      series: [
        { label: '16/11/2026 a 20/11/2026', points: pointsOf([8, 12, 0, 0, 0]) },
        { label: '11/11/2026 a 15/11/2026', points: pointsOf([4, 0, 0, 0, 0]) },
      ],
    });
    expect(source.parts).toEqual([['report'], ['report']]);
    expectValidCards(outcome);
  });

  it('leaves the overlay out when the periods have a different number of points', async () => {
    const outcome = await call('compare_metric', {
      metric: 'bookings_total',
      current: thisWeek,
      previous: { from: '2026-11-12', to: '2026-11-15' },
    });

    expect(outcome.cards?.map((card) => card.type)).toEqual(['metric', 'buttons']);
  });

  it('loads only the report part each metric reads', async () => {
    await call('compare_metric', { metric: 'average_rating', current: thisWeek });
    await call('breakdown', { metric: 'no_show_rate', by: 'doctor', ...thisWeek });
    await call('rank', { metric: 'cancellation_rate', by: 'doctor', ...thisWeek });
    await call('peak_demand', thisWeek);
    await call('overview', thisWeek);

    expect(source.parts).toEqual([
      ['insights'],
      ['insights'],
      ['operations'],
      ['insights'],
      ['insights'],
      ['report', 'insights', 'operations'],
    ]);
  });

  it('keeps a null percent when the previous value is zero and leaves out the comparison without data', async () => {
    const zero = await call('compare_metric', { metric: 'exams_total', current: thisWeek });
    expect(zero.response).toMatchObject({ delta: { absolute: 10, percent: null } });

    const rating = await call('compare_metric', { metric: 'average_rating', current: october });
    expect(rating.response).toMatchObject({ current: { value: null }, delta: null, note: 'no_data' });
    expect(rating.cards).toBeUndefined();
  });

  it('refuses periods in the future, reversed or longer than 366 days', async () => {
    expect((await call('compare_metric', { metric: 'appointments_total', current: { from: '2026-11-16', to: '2026-11-21' } })).response).toEqual({
      error: 'invalid_period',
      reason: 'future_period',
      period: { from: '2026-11-16', to: '2026-11-21' },
      today: '2026-11-20',
      maxDays: 366,
    });
    expect(
      (await call('compare_metric', { metric: 'appointments_total', current: thisWeek, previous: { from: '2026-11-10', to: '2026-11-01' } })).response,
    ).toMatchObject({ reason: 'end_before_start' });
    expect((await call('overview', { from: '2025-01-01', to: '2026-11-20' })).response).toMatchObject({ reason: 'period_too_long' });
    expect((await call('compare_metric', { metric: 'unknown', current: thisWeek })).response).toEqual({ error: 'invalid_args' });
    expect(source.loads).toEqual([]);
  });
});

describe('breakdown', () => {
  it('splits a metric by doctor with deltas per row in a table and a bar chart', async () => {
    const outcome = await call('breakdown', { metric: 'appointments_total', by: 'doctor', ...thisWeek, compareTo: lastWeek });

    expect(outcome.response).toMatchObject({
      top: 10,
      rows: [
        { label: untrusted('Dra. Ana'), value: 18, previous: 15, change: { absolute: 3, percent: 20 } },
        { label: untrusted('Dr. Bruno'), value: 12, previous: null, change: null },
      ],
    });
    const [table, chart, buttons] = outcome.cards ?? [];
    expect(table).toEqual({
      type: 'table',
      title: 'Consultas por médico · só os 10 com mais agendamentos',
      columns: [
        { key: 'label', label: 'Médico' },
        { key: 'value', label: '16/11/2026 a 20/11/2026', format: 'count' },
        { key: 'previous', label: '11/11/2026 a 15/11/2026', format: 'count' },
        { key: 'change', label: 'Variação', format: 'count' },
        { key: 'changePercent', label: 'Variação %', format: 'percent' },
      ],
      rows: [
        { label: 'Dra. Ana', value: 18, previous: 15, change: 3, changePercent: 20 },
        { label: 'Dr. Bruno', value: 12, previous: null, change: null, changePercent: null },
      ],
    });
    expect(chart).toMatchObject({
      type: 'chart',
      kind: 'bar',
      series: [
        { label: '16/11/2026 a 20/11/2026', points: [{ label: 'Dra. Ana', value: 18 }, { label: 'Dr. Bruno', value: 12 }] },
        { label: '11/11/2026 a 15/11/2026', points: [{ label: 'Dra. Ana', value: 15 }] },
      ],
    });
    expect(buttons).toMatchObject({ type: 'buttons', buttons: [{ action: { type: 'apply-period', ...thisWeek } }] });
    expectValidCards(outcome);
  });

  it('splits a series metric by day without comparison', async () => {
    const outcome = await call('breakdown', { metric: 'bookings_cancelled', by: 'day', ...thisWeek });

    expect(outcome.cards?.[0]).toMatchObject({
      columns: [{ key: 'label', label: 'Dia' }, { key: 'value', format: 'count' }],
      rows: [{ label: '16/11/2026', value: 1 }, { label: '17/11/2026', value: 2 }, expect.anything(), expect.anything(), expect.anything()],
    });
    expect(outcome.cards?.[1]).toMatchObject({ kind: 'line' });
    expectValidCards(outcome);
  });

  it('matches days by position and draws the comparison on the days of the current period', async () => {
    const outcome = await call('breakdown', { metric: 'bookings_total', by: 'day', ...thisWeek, compareTo: lastWeek });

    expect(outcome.response).toMatchObject({
      top: null,
      rows: [
        { label: '16/11/2026', value: 8, previous: 4, change: { absolute: 4, percent: 100 } },
        { label: '17/11/2026', value: 12, previous: 0, change: { absolute: 12, percent: null } },
        expect.anything(),
        expect.anything(),
        expect.anything(),
      ],
    });
    const days = ['16/11/2026', '17/11/2026', '18/11/2026', '19/11/2026', '20/11/2026'];
    expect(outcome.cards?.[1]).toMatchObject({
      kind: 'line',
      series: [
        { points: [8, 12, 0, 0, 0].map((value, index) => ({ label: days[index], value })) },
        { label: '11/11/2026 a 15/11/2026', points: [4, 0, 0, 0, 0].map((value, index) => ({ label: days[index], value })) },
      ],
    });
  });

  it('refuses unsupported metric and breakdown pairs and daily series of long periods', async () => {
    expect((await call('breakdown', { metric: 'median_lead_time', by: 'doctor', ...thisWeek })).response).toEqual({
      error: 'unsupported_breakdown',
      metric: 'median_lead_time',
      by: 'doctor',
      supported: [],
    });
    expect((await call('breakdown', { metric: 'appointments_total', by: 'day', ...thisWeek })).response).toMatchObject({
      error: 'unsupported_breakdown',
      supported: ['specialty', 'unit', 'doctor'],
    });
    expect((await call('breakdown', { metric: 'bookings_total', by: 'day', from: '2026-01-01', to: '2026-11-20' })).response).toEqual({
      error: 'daily_series_unavailable',
      metric: 'bookings_total',
      by: 'day',
    });
  });
});

describe('rank', () => {
  it('ranks rows by a metric in either order as a bar chart', async () => {
    const lowest = await call('rank', { metric: 'grid_occupancy', by: 'doctor', ...thisWeek, order: 'asc', limit: 1 });

    expect(lowest.response).toMatchObject({ order: 'asc', rows: [{ label: untrusted('Dr. Bruno'), value: 50 }] });
    expect(lowest.cards).toEqual([
      {
        type: 'chart',
        title: 'Ocupação da grade por médico · Menores',
        kind: 'bar',
        format: 'percent',
        series: [{ label: '16/11/2026 a 20/11/2026', points: [{ label: 'Dr. Bruno', value: 50 }] }],
      },
    ]);
    const highest = await call('rank', { metric: 'no_show_rate', by: 'doctor', ...thisWeek });
    expect(highest.response).toMatchObject({ order: 'desc', rows: [{ label: untrusted('Dr. Bruno'), value: 20 }, { label: untrusted('Dra. Ana'), value: 10 }] });
    const lowestRate = await call('rank', { metric: 'cancellation_rate', by: 'doctor', ...thisWeek, order: 'asc' });
    expect(lowestRate.response).toMatchObject({ top: 10, rows: [{ label: untrusted('Dra. Ana'), value: 11.1 }, { label: untrusted('Dr. Bruno'), value: 33.3 }] });
    expect(lowestRate.cards?.[0]).toMatchObject({
      title: 'Taxa de cancelamento por médico · Menores · só os 10 com mais agendamentos',
    });
    expect((await call('rank', { metric: 'reschedules', by: 'unit', ...thisWeek })).response).toMatchObject({
      error: 'unsupported_breakdown',
    });
  });

  it('offers the supported cuts of the metric as replies when a breakdown is unsupported', async () => {
    const outcome = await call('rank', { metric: 'appointments_cancelled', by: 'unit', ...thisWeek });
    expect(outcome.response).toMatchObject({ error: 'unsupported_breakdown', supported: ['specialty', 'doctor'] });
    expect(outcome.suggestions).toEqual(['Consultas canceladas por especialidade', 'Consultas canceladas por médico']);
  });
});

describe('peak_demand and overview', () => {
  it('lists the busiest weekdays and hours from the heatmap', async () => {
    const outcome = await call('peak_demand', thisWeek);

    expect(outcome.response).toMatchObject({
      bookings: 20,
      peaks: [
        { weekday: 3, hour: 14, total: 9 },
        { weekday: 1, hour: 9, total: 6 },
        { weekday: 1, hour: 10, total: 5 },
      ],
      byWeekday: [{ weekday: 1, total: 11 }, { weekday: 3, total: 9 }],
    });
    expect(outcome.cards?.[0]).toMatchObject({
      type: 'table',
      title: 'Horários de maior procura · 16/11/2026 a 20/11/2026',
      rows: [
        { weekday: 'quarta-feira', hour: '14:00', bookings: 9, share: 45 },
        { weekday: 'segunda-feira', hour: '09:00', bookings: 6, share: 30 },
        { weekday: 'segunda-feira', hour: '10:00', bookings: 5, share: 25 },
      ],
    });
    expectValidCards(outcome);
  });

  it('answers a compact snapshot of every metric without cards', async () => {
    const outcome = await call('overview', thisWeek, { ...context, locale: 'en' });

    expect(outcome.cards).toBeUndefined();
    expect(outcome.response).toMatchObject({
      period: thisWeek,
      granularity: 'day',
      metrics: { appointments_total: 30, cancellation_rate: 20, exams_total: 10, average_rating: null },
    });
    expect(JSON.stringify(outcome.response)).not.toMatch(/patient|email|cpf/i);
  });

  it('writes the card labels in the language of the interface', async () => {
    const outcome = await call('breakdown', { metric: 'appointments_total', by: 'doctor', ...thisWeek }, { ...context, locale: 'en' });
    expect(outcome.cards?.[0]).toMatchObject({ title: 'Appointments by doctor · top 10 by bookings only', columns: [{ label: 'Doctor' }, { label: '11/16/2026 to 11/20/2026' }] });
  });
});
