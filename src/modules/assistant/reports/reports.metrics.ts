import {
  averageOf,
  rateOf,
  shareOf,
  TOP_DOCTORS,
  TOP_ITEMS,
  type AdminInsights,
  type AdminReport,
  type OperationTotals,
} from '../../admin-reports/admin-reports.model.js';
import { addCivilDays, DAY } from '../../../lib/time.js';
import type { valueFormats } from '../assistant.cards.js';

export interface ReportsData {
  report: AdminReport;
  insights: AdminInsights;
  operations: OperationTotals;
}

export const reportParts = ['report', 'insights', 'operations'] as const satisfies readonly (keyof ReportsData)[];

export type ReportPart = (typeof reportParts)[number];

export type ValueFormat = (typeof valueFormats)[number];
export type Direction = 'up' | 'down';

export const entityDimensions = ['specialty', 'exam_type', 'unit', 'doctor'] as const;
export const timeDimensions = ['day', 'week'] as const;
export const dimensions = [...entityDimensions, ...timeDimensions] as const;

export type EntityDimension = (typeof entityDimensions)[number];
export type TimeDimension = (typeof timeDimensions)[number];
export type Dimension = (typeof dimensions)[number];

export interface BreakdownRow {
  key: string;
  label: string;
  value: number | null;
}

interface Breakdown {
  part: ReportPart;
  rows: (data: ReportsData) => BreakdownRow[];
  top?: number;
}

interface SeriesBucket {
  start: string;
  parts: readonly number[];
}

interface SeriesDefinition {
  buckets: (data: ReportsData) => SeriesBucket[];
  combine: (parts: readonly number[]) => number | null;
}

interface MetricDefinition {
  part: ReportPart;
  format: ValueFormat;
  better: Direction;
  value: (data: ReportsData) => number | null;
  series?: SeriesDefinition;
  breakdowns: Partial<Record<EntityDimension, Breakdown>>;
}

export interface Delta {
  absolute: number;
  percent: number | null;
}

export type SeriesResult =
  | { points: BreakdownRow[]; granularity: 'day' | 'week' }
  | { error: 'no_series' | 'daily_series_unavailable' };

const oneDecimal = (value: number) => Math.round(value * 10) / 10;

export const percentOf = (share: number | null) => (share === null ? null : oneDecimal(share * 100));

const ranked =
  <Row extends { id: string; name: string }>(list: (data: ReportsData) => readonly Row[], read: (row: Row) => number | null) =>
  (data: ReportsData): BreakdownRow[] =>
    list(data).map((row) => ({ key: row.id, label: row.name, value: read(row) }));

const doctorsOf = ({ insights }: ReportsData) => insights.doctors;
const unitsOf = ({ insights }: ReportsData) => insights.units;
const specialtiesOf = ({ insights }: ReportsData) => insights.specialties;
const operatingDoctors = ({ operations }: ReportsData) => operations.doctors;
const operatingUnits = ({ operations }: ReportsData) => operations.units;

const topDoctors = (read: (row: AdminInsights['doctors'][number]) => number | null): Breakdown => ({
  part: 'insights',
  rows: ranked(doctorsOf, read),
  top: TOP_DOCTORS,
});

const bySpecialty = (read: (row: AdminInsights['specialties'][number]) => number | null): Breakdown => ({
  part: 'insights',
  rows: ranked(specialtiesOf, read),
});

const sum = (parts: readonly number[]) => parts.reduce((total, part) => total + part, 0);

const statusSeries = (status: 'total' | 'completed' | 'cancelled'): SeriesDefinition => ({
  buckets: ({ report }) => report.series.map((bucket) => ({ start: bucket.start, parts: [bucket[status]] })),
  combine: sum,
});

const satisfactionSeries = (combine: SeriesDefinition['combine']): SeriesDefinition => ({
  buckets: ({ insights }) =>
    insights.satisfaction.series.map(({ start, average, ratings }) => ({
      start,
      parts: [(average ?? 0) * ratings, ratings],
    })),
  combine,
});

const bothKinds = (status: 'total' | 'completed' | 'cancelled') => (data: ReportsData) =>
  data.report.appointments[status] + data.report.exams[status];

export const metrics = {
  appointments_total: {
    part: 'report',
    format: 'count',
    better: 'up',
    value: ({ report }) => report.appointments.total,
    breakdowns: {
      specialty: { part: 'report', rows: ranked(({ report }) => report.topSpecialties, (row) => row.total), top: TOP_ITEMS },
      doctor: topDoctors((row) => row.total),
      unit: { part: 'insights', rows: ranked(unitsOf, (row) => row.appointments) },
    },
  },
  appointments_completed: {
    part: 'report',
    format: 'count',
    better: 'up',
    value: ({ report }) => report.appointments.completed,
    breakdowns: {
      specialty: bySpecialty((row) => row.completed),
      doctor: topDoctors((row) => row.completed),
      unit: { part: 'operations', rows: ranked(operatingUnits, (row) => row.completed) },
    },
  },
  appointments_cancelled: {
    part: 'report',
    format: 'count',
    better: 'down',
    value: ({ report }) => report.appointments.cancelled,
    breakdowns: {
      specialty: bySpecialty((row) => row.cancelled),
      doctor: topDoctors((row) => row.cancelled),
    },
  },
  cancellation_rate: {
    part: 'report',
    format: 'percent',
    better: 'down',
    value: ({ report }) => percentOf(shareOf(report.appointments.cancelled, report.appointments.total)),
    breakdowns: {
      specialty: bySpecialty((row) => percentOf(shareOf(row.cancelled, row.total))),
      doctor: topDoctors((row) => percentOf(shareOf(row.cancelled, row.total))),
    },
  },
  no_show_rate: {
    part: 'report',
    format: 'percent',
    better: 'down',
    value: ({ report }) => percentOf(report.appointments.noShowRate),
    breakdowns: {
      specialty: bySpecialty((row) => percentOf(rateOf(row.noShow, row.completed))),
      doctor: { part: 'operations', rows: ranked(operatingDoctors, (row) => percentOf(row.noShowRate)) },
      unit: { part: 'operations', rows: ranked(operatingUnits, (row) => percentOf(row.noShowRate)) },
    },
  },
  exams_total: {
    part: 'report',
    format: 'count',
    better: 'up',
    value: ({ report }) => report.exams.total,
    breakdowns: {
      exam_type: { part: 'report', rows: ranked(({ report }) => report.topExamTypes, (row) => row.total), top: TOP_ITEMS },
      unit: { part: 'insights', rows: ranked(unitsOf, (row) => row.exams) },
    },
  },
  exams_completed: {
    part: 'report',
    format: 'count',
    better: 'up',
    value: ({ report }) => report.exams.completed,
    breakdowns: {},
  },
  bookings_total: {
    part: 'report',
    format: 'count',
    better: 'up',
    value: bothKinds('total'),
    series: statusSeries('total'),
    breakdowns: { unit: { part: 'insights', rows: ranked(unitsOf, (row) => row.total) } },
  },
  bookings_completed: {
    part: 'report',
    format: 'count',
    better: 'up',
    value: bothKinds('completed'),
    series: statusSeries('completed'),
    breakdowns: { unit: { part: 'insights', rows: ranked(unitsOf, (row) => row.completed) } },
  },
  bookings_cancelled: {
    part: 'report',
    format: 'count',
    better: 'down',
    value: bothKinds('cancelled'),
    series: statusSeries('cancelled'),
    breakdowns: { unit: { part: 'insights', rows: ranked(unitsOf, (row) => row.cancelled) } },
  },
  new_accounts: {
    part: 'insights',
    format: 'count',
    better: 'up',
    value: ({ insights }) => insights.signups.total,
    series: {
      buckets: ({ insights }) => insights.signups.series.map(({ start, total }) => ({ start, parts: [total] })),
      combine: sum,
    },
    breakdowns: {},
  },
  average_rating: {
    part: 'insights',
    format: 'rating',
    better: 'up',
    value: ({ insights }) => insights.satisfaction.average,
    series: satisfactionSeries(([points = 0, ratings = 0]) => averageOf(points, ratings)),
    breakdowns: {
      doctor: { part: 'operations', rows: ranked(operatingDoctors, (row) => row.average) },
      unit: { part: 'operations', rows: ranked(operatingUnits, (row) => row.average) },
    },
  },
  rating_count: {
    part: 'insights',
    format: 'count',
    better: 'up',
    value: ({ insights }) => insights.satisfaction.ratings,
    series: satisfactionSeries(([, ratings = 0]) => ratings),
    breakdowns: {
      doctor: { part: 'operations', rows: ranked(operatingDoctors, (row) => row.ratings) },
      unit: { part: 'operations', rows: ranked(operatingUnits, (row) => row.ratings) },
    },
  },
  grid_occupancy: {
    part: 'insights',
    format: 'percent',
    better: 'up',
    value: ({ insights }) => percentOf(insights.occupancy.occupancy),
    breakdowns: {
      doctor: { part: 'operations', rows: ranked(operatingDoctors, (row) => percentOf(row.occupancy)) },
      unit: { part: 'operations', rows: ranked(operatingUnits, (row) => percentOf(row.occupancy)) },
    },
  },
  median_lead_time: {
    part: 'insights',
    format: 'hours',
    better: 'down',
    value: ({ insights }) => insights.leadTime.medianHours,
    breakdowns: {},
  },
  reschedules: {
    part: 'insights',
    format: 'count',
    better: 'down',
    value: ({ insights }) => insights.reschedules.total,
    breakdowns: {},
  },
} satisfies Record<string, MetricDefinition>;

export type MetricKey = keyof typeof metrics;

export const metricKeys = Object.keys(metrics) as [MetricKey, ...MetricKey[]];

export const metricOf = (key: MetricKey): MetricDefinition => metrics[key];

export function supportedDimensions(key: MetricKey): Dimension[] {
  const metric = metricOf(key);
  const entities = entityDimensions.filter((dimension) => metric.breakdowns[dimension]);
  return metric.series ? [...entities, ...timeDimensions] : entities;
}

export function deltaOf(current: number, previous: number): Delta {
  return {
    absolute: oneDecimal(current - previous),
    percent: previous === 0 ? null : oneDecimal(((current - previous) / Math.abs(previous)) * 100),
  };
}

export const isTimeDimension = (dimension: Dimension): dimension is TimeDimension =>
  (timeDimensions as readonly Dimension[]).includes(dimension);

export function partsFor(key: MetricKey, by?: Dimension): ReportPart[] {
  const metric = metricOf(key);
  const breakdown = by && !isTimeDimension(by) ? metric.breakdowns[by] : undefined;
  return [breakdown?.part ?? metric.part];
}

const WEEK_DAYS = 7;

const periodWeekOf = (day: string, from: string) =>
  addCivilDays(from, Math.floor(Math.round((Date.parse(day) - Date.parse(from)) / DAY) / WEEK_DAYS) * WEEK_DAYS);

export function seriesOf(key: MetricKey, data: ReportsData, granularity: TimeDimension): SeriesResult {
  const { series, part } = metricOf(key);
  if (!series) return { error: 'no_series' };
  const { granularity: native, from } = data[part].period;
  if (granularity === 'day' && native !== 'day') return { error: 'daily_series_unavailable' };
  const groups = new Map<string, number[]>();
  for (const { start, parts } of series.buckets(data)) {
    const group = granularity === 'week' && native === 'day' ? periodWeekOf(start, from) : start;
    const current = groups.get(group) ?? [];
    groups.set(
      group,
      parts.map((part, index) => part + (current[index] ?? 0)),
    );
  }
  return {
    granularity,
    points: [...groups].map(([start, parts]) => ({ key: start, label: start, value: series.combine(parts) })),
  };
}

export function breakdownOf(key: MetricKey, dimension: EntityDimension, data: ReportsData) {
  const breakdown = metricOf(key).breakdowns[dimension];
  return breakdown ? { rows: breakdown.rows(data), top: breakdown.top } : null;
}
