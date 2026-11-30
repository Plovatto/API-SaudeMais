import { describe, expect, it, vi } from 'vitest';
import { onlyLoaded, reportsSourceOf } from '@/modules/assistant/reports/reports.data.js';
import {
  breakdownOf,
  deltaOf,
  entityDimensions,
  metricKeys,
  metricOf,
  partsFor,
  seriesOf,
  supportedDimensions,
  type ReportPart,
  type ReportsData,
} from '@/modules/assistant/reports/reports.metrics.js';
import { periodProblem, precedingPeriod, weekStartOf } from '@/modules/assistant/reports/reports.periods.js';
import { reportsData } from './support/reports-data.js';

const week = { from: '2026-11-02', to: '2026-11-08' };

const data = reportsData(week, {
  appointments: { total: 40, completed: 24, cancelled: 10, noShow: 6 },
  exams: { total: 12, completed: 9, cancelled: 1 },
  daily: [
    { total: 10, completed: 4, cancelled: 2 },
    { total: 6, completed: 5, cancelled: 1 },
  ],
  signups: [2, 0, 3],
  ratings: [
    { average: 4, ratings: 2 },
    { average: 5, ratings: 2 },
  ],
  doctors: [
    { id: 'd1', name: 'Dra. Ana', total: 20, completed: 12, cancelled: 5, noShowRate: 0.1, occupancy: 0.75, average: 4.5 },
    { id: 'd2', name: 'Dr. Bruno', total: 0, completed: 0, cancelled: 0, noShowRate: null, occupancy: null, average: null },
  ],
  specialties: [{ id: 's1', name: 'Cardiologia', total: 18 }],
  specialtyOutcomes: [
    { id: 's1', name: 'Cardiologia', total: 18, completed: 9, noShow: 3, cancelled: 4 },
    { id: 's2', name: 'Pediatria', total: 2, completed: 0, noShow: 0, cancelled: 2 },
  ],
  occupancy: 0.625,
  medianHours: 72.5,
  reschedules: 4,
});

const valueOf = (key: (typeof metricKeys)[number]) => metricOf(key).value(data);

describe('reports metric catalog', () => {
  it('reads every metric from the admin reports results', () => {
    expect(Object.fromEntries(metricKeys.map((key) => [key, valueOf(key)]))).toEqual({
      appointments_total: 40,
      appointments_completed: 24,
      appointments_cancelled: 10,
      cancellation_rate: 25,
      no_show_rate: 20,
      exams_total: 12,
      exams_completed: 9,
      bookings_total: 52,
      bookings_completed: 33,
      bookings_cancelled: 11,
      new_accounts: 5,
      average_rating: 4.5,
      rating_count: 4,
      grid_occupancy: 62.5,
      median_lead_time: 72.5,
      reschedules: 4,
    });
  });

  it('gives each metric a format and the direction that is better', () => {
    expect(metricOf('cancellation_rate')).toMatchObject({ format: 'percent', better: 'down' });
    expect(metricOf('average_rating')).toMatchObject({ format: 'rating', better: 'up' });
    expect(metricOf('median_lead_time')).toMatchObject({ format: 'hours', better: 'down' });
    expect(metricOf('appointments_total')).toMatchObject({ format: 'count', better: 'up' });
  });

  it('answers null rates and averages when there is nothing to divide', () => {
    const empty = reportsData(week);
    expect(metricOf('cancellation_rate').value(empty)).toBeNull();
    expect(metricOf('no_show_rate').value(empty)).toBeNull();
    expect(metricOf('average_rating').value(empty)).toBeNull();
    expect(metricOf('grid_occupancy').value(empty)).toBeNull();
    expect(metricOf('appointments_total').value(empty)).toBe(0);
  });

  it('lists only the breakdowns the data supports', () => {
    expect(supportedDimensions('appointments_total')).toEqual(['specialty', 'unit', 'doctor']);
    expect(supportedDimensions('bookings_total')).toEqual(['unit', 'day', 'week']);
    expect(supportedDimensions('average_rating')).toEqual(['unit', 'doctor', 'day', 'week']);
    expect(supportedDimensions('median_lead_time')).toEqual([]);
    expect(breakdownOf('exams_completed', 'doctor', data)).toBeNull();
  });

  it('breaks a metric down by entity and keeps the top limit of ranked lists', () => {
    expect(breakdownOf('cancellation_rate', 'doctor', data)).toEqual({
      rows: [
        { key: 'd1', label: 'Dra. Ana', value: 25 },
        { key: 'd2', label: 'Dr. Bruno', value: null },
      ],
      top: 10,
    });
    expect(breakdownOf('appointments_total', 'specialty', data)).toEqual({
      rows: [{ key: 's1', label: 'Cardiologia', value: 18 }],
      top: 5,
    });
    expect(breakdownOf('grid_occupancy', 'doctor', data)?.rows[0]?.value).toBe(75);
  });

  it('breaks the appointment outcomes down by specialty', () => {
    expect(breakdownOf('no_show_rate', 'specialty', data)).toEqual({
      rows: [
        { key: 's1', label: 'Cardiologia', value: 25 },
        { key: 's2', label: 'Pediatria', value: null },
      ],
    });
    expect(breakdownOf('cancellation_rate', 'specialty', data)?.rows.map(({ value }) => value)).toEqual([22.2, 100]);
    expect(breakdownOf('appointments_completed', 'specialty', data)?.rows.map(({ value }) => value)).toEqual([9, 0]);
    expect(breakdownOf('appointments_cancelled', 'specialty', data)?.rows.map(({ value }) => value)).toEqual([4, 2]);
  });
});

describe('reports metric series', () => {
  it('reads the daily series and groups it into weeks from the first day of the period', () => {
    const daily = seriesOf('bookings_total', data, 'day');
    expect(daily).toMatchObject({ granularity: 'day' });
    expect('points' in daily && daily.points.slice(0, 3)).toEqual([
      { key: '2026-11-02', label: '2026-11-02', value: 10 },
      { key: '2026-11-03', label: '2026-11-03', value: 6 },
      { key: '2026-11-04', label: '2026-11-04', value: 0 },
    ]);
    expect(seriesOf('bookings_total', data, 'week')).toEqual({
      granularity: 'week',
      points: [{ key: '2026-11-02', label: '2026-11-02', value: 16 }],
    });
  });

  it('cuts weeks from the first day of the period like the report page, not on Mondays', () => {
    const fromWednesday = { from: '2026-11-04', to: '2026-11-17' };
    const daily = Array.from({ length: 14 }, (_, index) => ({ total: index + 1, completed: 0, cancelled: 0 }));
    expect(seriesOf('bookings_total', reportsData(fromWednesday, { daily }), 'week')).toEqual({
      granularity: 'week',
      points: [
        { key: '2026-11-04', label: '2026-11-04', value: 28 },
        { key: '2026-11-11', label: '2026-11-11', value: 77 },
      ],
    });
  });

  it('weights a weekly average rating by the ratings of each day instead of averaging the days', () => {
    const uneven = reportsData(week, { ratings: [{ average: 4, ratings: 1 }, { average: 5, ratings: 3 }] });
    expect(seriesOf('average_rating', uneven, 'week')).toEqual({
      granularity: 'week',
      points: [{ key: '2026-11-02', label: '2026-11-02', value: 4.8 }],
    });
  });

  it('refuses metrics without a series and daily series of long periods', () => {
    expect(seriesOf('appointments_total', data, 'day')).toEqual({ error: 'no_series' });
    const long = reportsData({ from: '2026-01-01', to: '2026-06-30' });
    expect(seriesOf('bookings_total', long, 'day')).toEqual({ error: 'daily_series_unavailable' });
    expect(seriesOf('bookings_total', long, 'week')).toMatchObject({ granularity: 'week' });
  });
});

describe('reports deltas and periods', () => {
  it('computes absolute and percent changes, with a null percent when the previous value is zero', () => {
    expect(deltaOf(120, 100)).toEqual({ absolute: 20, percent: 20 });
    expect(deltaOf(4.2, 4.5)).toEqual({ absolute: -0.3, percent: -6.7 });
    expect(deltaOf(5, 0)).toEqual({ absolute: 5, percent: null });
    expect(deltaOf(0, 0)).toEqual({ absolute: 0, percent: null });
  });

  it('defaults the comparison to the preceding period of the same length', () => {
    expect(precedingPeriod({ from: '2026-03-01', to: '2026-03-31' })).toEqual({ from: '2026-01-29', to: '2026-02-28' });
    expect(precedingPeriod({ from: '2026-11-16', to: '2026-11-22' })).toEqual({ from: '2026-11-09', to: '2026-11-15' });
  });

  it('refuses reversed, too long and future periods', () => {
    const today = '2026-11-20';
    expect(periodProblem({ from: '2026-11-01', to: '2026-11-20' }, today)).toBeNull();
    expect(periodProblem({ from: '2026-11-10', to: '2026-11-01' }, today)).toBe('end_before_start');
    expect(periodProblem({ from: '2025-11-18', to: '2026-11-19' }, today)).toBe('period_too_long');
    expect(periodProblem({ from: '2025-11-19', to: '2026-11-19' }, today)).toBeNull();
    expect(periodProblem({ from: '2026-11-15', to: '2026-11-21' }, today)).toBe('future_period');
  });

  it('finds the Monday that starts the week', () => {
    expect(weekStartOf('2026-11-20')).toBe('2026-11-16');
    expect(weekStartOf('2026-11-16')).toBe('2026-11-16');
    expect(weekStartOf('2026-11-22')).toBe('2026-11-16');
  });
});

const withOnly = (parts: readonly ReportPart[]): ReportsData =>
  onlyLoaded(Object.fromEntries(parts.map((part) => [part, data[part]])));

describe('reports parts', () => {
  it('reads every metric, series and breakdown from the report parts it declares', () => {
    for (const key of metricKeys) {
      const declared = withOnly(partsFor(key));
      expect(metricOf(key).value(declared)).toBe(valueOf(key));
      if (metricOf(key).series) expect(seriesOf(key, declared, 'week')).toEqual(seriesOf(key, data, 'week'));
      for (const dimension of entityDimensions.filter((by) => supportedDimensions(key).includes(by))) {
        expect(breakdownOf(key, dimension, withOnly(partsFor(key, dimension)))).toEqual(breakdownOf(key, dimension, data));
      }
    }
  });

  it('asks the admin reports service only for the parts it needs', async () => {
    const service = {
      report: vi.fn(() => Promise.resolve(data.report)),
      insights: vi.fn(() => Promise.resolve(data.insights)),
      operationTotals: vi.fn(() => Promise.resolve(data.operations)),
    };
    const loaded = await reportsSourceOf(service).load(week, new Date(), 'pt', ['insights']);

    expect(loaded.insights).toBe(data.insights);
    expect(() => loaded.report).toThrow('The report report part was not loaded');
    expect(service.insights).toHaveBeenCalledOnce();
    expect(service.report).not.toHaveBeenCalled();
    expect(service.operationTotals).not.toHaveBeenCalled();
  });
});
