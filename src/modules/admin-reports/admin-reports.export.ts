import { perLocale, type Locale } from '../../lib/locale.js';
import { translate, type Message } from '../../lib/messages.js';
import { formatCivilDay } from '../../lib/time.js';
import { periodRange, reportFileStem, reportText as text } from './admin-reports.messages.js';
import type { AdminInsights, AdminReport, ReportFormat } from './admin-reports.model.js';

type KindTotals = AdminReport['appointments'] | AdminReport['exams'];
type StatusKey = Exclude<keyof AdminReport['series'][number], 'start'>;

interface SummaryLine {
  label: Message;
  value: (totals: KindTotals) => number | null;
  percent?: boolean;
}

export const SUMMARY_KINDS = [
  { label: text.appointments, of: (report: AdminReport): KindTotals => report.appointments },
  { label: text.exams, of: (report: AdminReport): KindTotals => report.exams },
] as const;

export const SUMMARY_LINES: SummaryLine[] = [
  { label: text.total, value: ({ total }) => total },
  { label: text.pending, value: ({ pending }) => pending },
  { label: text.confirmed, value: ({ confirmed }) => confirmed },
  { label: text.awaitingRecord, value: ({ awaitingRecord }) => awaitingRecord },
  { label: text.completed, value: ({ completed }) => completed },
  { label: text.noShow, value: ({ noShow }) => noShow },
  { label: text.noShowRate, value: (totals) => ('noShowRate' in totals ? totals.noShowRate : null), percent: true },
  { label: text.expired, value: ({ expired }) => expired },
  { label: text.cancelled, value: ({ cancelled }) => cancelled },
  { label: text.lateCancellations, value: ({ lateCancellations }) => lateCancellations },
  { label: text.cancelledByPatient, value: ({ cancelledBy }) => cancelledBy.patient },
  { label: text.cancelledByDoctor, value: ({ cancelledBy }) => cancelledBy.doctor },
  { label: text.cancelledByAdmin, value: ({ cancelledBy }) => cancelledBy.admin },
  { label: text.cancelledBySystem, value: ({ cancelledBy }) => cancelledBy.system },
];

export const SERIES_COLUMNS: { key: StatusKey; label: Message }[] = [
  { key: 'total', label: text.total },
  { key: 'completed', label: text.completed },
  { key: 'noShow', label: text.noShow },
  { key: 'cancelled', label: text.cancelled },
  { key: 'confirmed', label: text.confirmed },
  { key: 'pending', label: text.pending },
  { key: 'awaitingRecord', label: text.awaitingRecord },
  { key: 'expired', label: text.expired },
];

export const RANKINGS = [
  {
    heading: text.topSpecialties,
    label: text.specialty,
    of: (report: AdminReport) => report.topSpecialties,
  },
  {
    heading: text.topExamTypes,
    label: text.examType,
    of: (report: AdminReport) => report.topExamTypes,
  },
] as const;

export type ExportInsights = Pick<AdminInsights, 'doctors' | 'units'>;

interface BreakdownColumn<Row> {
  label: Message;
  of: (row: Row) => number;
}

interface Outcomes {
  total: number;
  completed: number;
  noShow: number;
  cancelled: number;
}

const outcomeColumns = <Row extends Outcomes>(...kinds: BreakdownColumn<Row>[]): BreakdownColumn<Row>[] => [
  { label: text.total, of: ({ total }) => total },
  ...kinds,
  { label: text.completed, of: ({ completed }) => completed },
  { label: text.noShow, of: ({ noShow }) => noShow },
  { label: text.cancelled, of: ({ cancelled }) => cancelled },
];

function breakdown<Row extends Outcomes & { name: string }>(
  complete: boolean,
  heading: Message,
  label: Message,
  rowsOf: (insights: ExportInsights) => Row[],
  columns: BreakdownColumn<Row>[],
) {
  return {
    complete,
    heading,
    labels: columns.map((column) => column.label),
    label,
    of: (insights: ExportInsights) =>
      rowsOf(insights).map((row) => ({ name: row.name, values: columns.map((column) => column.of(row)) })),
  };
}

export const BREAKDOWNS = [
  breakdown<ExportInsights['doctors'][number]>(
    false,
    text.topDoctors,
    text.doctor,
    ({ doctors }) => doctors,
    outcomeColumns(),
  ),
  breakdown<ExportInsights['units'][number]>(
    true,
    text.byUnit,
    text.unit,
    ({ units }) => units,
    outcomeColumns(
      { label: text.appointments, of: ({ appointments }) => appointments },
      { label: text.exams, of: ({ exams }) => exams },
    ),
  ),
];

export const seriesTotal = ({ series }: AdminReport, key: StatusKey) =>
  series.reduce((sum, bucket) => sum + bucket[key], 0);

export const columnTotals = (rows: readonly { values: readonly number[] }[]) =>
  rows.reduce<number[]>((sums, { values }) => values.map((value, index) => (sums[index] ?? 0) + value), []);

export const percentFormat = perLocale(
  (tag) => new Intl.NumberFormat(tag, { style: 'percent', maximumFractionDigits: 1 }),
);

export const periodLabel = ({ period }: AdminReport, locale: Locale) =>
  translate(periodRange(formatCivilDay(period.from, locale), formatCivilDay(period.to, locale)), locale);

export const seriesStartLabel = ({ period }: AdminReport): Message =>
  period.granularity === 'day' ? text.day : text.weekStart;

export const seriesTitle = ({ period }: AdminReport): Message =>
  period.granularity === 'day' ? text.perDay : text.perWeek;

export const isEmptyReport = ({ appointments, exams }: AdminReport) => appointments.total + exams.total === 0;

export const reportFileName = ({ period }: AdminReport, format: ReportFormat, locale: Locale) =>
  `${translate(reportFileStem(period.from, period.to), locale)}.${format}`;
