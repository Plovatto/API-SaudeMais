import { MAX_RATING_SCORE } from '../../database/schema/visit-ratings.js';
import { perLocale, type Locale } from '../../lib/locale.js';
import { translate, type Message } from '../../lib/messages.js';
import { formatCivilDay } from '../../lib/time.js';
import {
  periodRange,
  ratingTagText,
  reportFileStem,
  reportText as text,
  starsLabel,
} from './admin-reports.messages.js';
import type { AdminInsights, AdminOperations, AdminReport, ReportFormat } from './admin-reports.model.js';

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

const bothKinds = (report: AdminReport, value: (totals: KindTotals) => number) =>
  SUMMARY_KINDS.reduce((sum, kind) => sum + value(kind.of(report)), 0);

export const HEADLINES: { label: Message; of: (report: AdminReport) => number }[] = [
  { label: text.bookings, of: (report) => bothKinds(report, ({ total }) => total) },
  { label: text.appointments, of: ({ appointments }) => appointments.total },
  { label: text.exams, of: ({ exams }) => exams.total },
  { label: text.completed, of: (report) => bothKinds(report, ({ completed }) => completed) },
  { label: text.noShow, of: (report) => bothKinds(report, ({ noShow }) => noShow) },
  { label: text.cancelled, of: (report) => bothKinds(report, ({ cancelled }) => cancelled) },
];

export const SERIES_COLUMNS:{ key: StatusKey; label: Message }[] = [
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

export type ExportInsights = Pick<AdminInsights, 'doctors' | 'units'> & { operations: AdminOperations };

export type CellFormat = 'count' | 'percent' | 'decimal' | 'text';

export type CellValue = number | string | null;

interface BreakdownColumn<Row> {
  label: Message;
  of: (row: Row, locale: Locale) => CellValue;
  format?: CellFormat;
}

interface Outcomes {
  total: number;
  completed: number;
  noShow: number;
  cancelled: number;
}

type OperationRow = AdminOperations['doctors'][number];

const outcomeColumns = <Row extends Outcomes>(...kinds: BreakdownColumn<Row>[]): BreakdownColumn<Row>[] => [
  { label: text.total, of: ({ total }) => total },
  ...kinds,
  { label: text.completed, of: ({ completed }) => completed },
  { label: text.noShow, of: ({ noShow }) => noShow },
  { label: text.cancelled, of: ({ cancelled }) => cancelled },
];

const operationColumns: BreakdownColumn<OperationRow>[] = [
  { label: text.offered, of: ({ offered }) => offered },
  { label: text.booked, of: ({ booked }) => booked },
  { label: text.occupancy, of: ({ occupancy }) => occupancy, format: 'percent' },
  { label: text.completed, of: ({ completed }) => completed },
  { label: text.noShow, of: ({ noShow }) => noShow },
  { label: text.noShowRate, of: ({ noShowRate }) => noShowRate, format: 'percent' },
  { label: text.awaitingRecord, of: ({ awaitingRecord }) => awaitingRecord },
  { label: text.lateCancellations, of: ({ lateCancellations }) => lateCancellations },
];

const satisfactionColumns: BreakdownColumn<OperationRow>[] = [
  { label: text.ratings, of: ({ ratings }) => ratings },
  { label: text.average, of: ({ average }) => average, format: 'decimal' },
  ...Array.from({ length: MAX_RATING_SCORE }, (_, index): BreakdownColumn<OperationRow> => ({
    label: starsLabel(index + 1),
    of: ({ distribution }) => distribution[index] ?? 0,
  })),
  {
    label: text.topTags,
    of: ({ topTags }, locale) => topTags.map(({ tag }) => translate(ratingTagText[tag], locale)).join(', ') || null,
    format: 'text',
  },
];

interface Breakdown<Row> {
  complete: boolean;
  heading: Message;
  label: Message;
  rowsOf: (insights: ExportInsights) => Row[];
  nameOf: (row: Row, locale: Locale) => string;
  columns: BreakdownColumn<Row>[];
  only?: (row: Row) => boolean;
}

const named = ({ name }: { name: string }) => name;

function breakdown<Row>({ complete, heading, label, rowsOf, nameOf, columns, only = () => true }: Breakdown<Row>) {
  return {
    complete,
    heading,
    label,
    labels: columns.map((column) => column.label),
    formats: columns.map((column): CellFormat => column.format ?? 'count'),
    of: (insights: ExportInsights, locale: Locale) =>
      rowsOf(insights)
        .filter(only)
        .map((row) => ({ name: nameOf(row, locale), values: columns.map((column) => column.of(row, locale)) })),
  };
}

const rated = ({ ratings }: OperationRow) => ratings > 0;

export const BREAKDOWNS = [
  breakdown<ExportInsights['doctors'][number]>({
    complete: false,
    heading: text.topDoctors,
    label: text.doctor,
    rowsOf: ({ doctors }) => doctors,
    nameOf: named,
    columns: outcomeColumns(),
  }),
  breakdown<ExportInsights['units'][number]>({
    complete: true,
    heading: text.byUnit,
    label: text.unit,
    rowsOf: ({ units }) => units,
    nameOf: named,
    columns: outcomeColumns(
      { label: text.appointments, of: ({ appointments }) => appointments },
      { label: text.exams, of: ({ exams }) => exams },
    ),
  }),
  breakdown<OperationRow>({
    complete: false,
    heading: text.operationsByDoctor,
    label: text.doctor,
    rowsOf: ({ operations }) => operations.doctors,
    nameOf: named,
    columns: operationColumns,
  }),
  breakdown<OperationRow>({
    complete: false,
    heading: text.operationsByUnit,
    label: text.unit,
    rowsOf: ({ operations }) => operations.units,
    nameOf: named,
    columns: operationColumns,
  }),
  breakdown<AdminOperations['leadTime'][number]>({
    complete: false,
    heading: text.leadTimeByKind,
    label: text.kind,
    rowsOf: ({ operations }) => operations.leadTime,
    nameOf: ({ kind }, locale) => translate(kind === 'exam' ? text.exams : text.appointments, locale),
    columns: [
      { label: text.bookings, of: ({ bookings }) => bookings },
      { label: text.averageHours, of: ({ averageHours }) => averageHours, format: 'decimal' },
    ],
  }),
  breakdown<OperationRow>({
    complete: false,
    heading: text.satisfactionByDoctor,
    label: text.doctor,
    rowsOf: ({ operations }) => operations.doctors,
    nameOf: named,
    columns: satisfactionColumns,
    only: rated,
  }),
  breakdown<OperationRow>({
    complete: false,
    heading: text.satisfactionByUnit,
    label: text.unit,
    rowsOf: ({ operations }) => operations.units,
    nameOf: named,
    columns: satisfactionColumns,
    only: rated,
  }),
  breakdown<AdminOperations['comments'][number]>({
    complete: false,
    heading: text.latestComments,
    label: text.visitMonth,
    rowsOf: ({ operations }) => operations.comments,
    nameOf: ({ visitedIn }) => visitedIn.split('-').reverse().join('/'),
    columns: [
      { label: text.doctor, of: ({ doctor }) => doctor, format: 'text' },
      { label: text.unit, of: ({ unit }) => unit, format: 'text' },
      { label: text.score, of: ({ score }) => score },
      { label: text.comment, of: ({ comment }) => comment, format: 'text' },
    ],
  }),
];

export const seriesTotal = ({ series }: AdminReport, key: StatusKey) =>
  series.reduce((sum, bucket) => sum + bucket[key], 0);

export const columnTotals = (rows: readonly { values: readonly CellValue[] }[]) =>
  rows.reduce<number[]>(
    (sums, { values }) => values.map((value, index) => (sums[index] ?? 0) + (typeof value === 'number' ? value : 0)),
    [],
  );

const percentFormat = perLocale(
  (tag) => new Intl.NumberFormat(tag, { style: 'percent', maximumFractionDigits: 1 }),
);

const decimalFormat = perLocale((tag) => new Intl.NumberFormat(tag, { maximumFractionDigits: 1 }));

export function formatCell(value: CellValue, format: CellFormat, locale: Locale): string {
  if (value === null) return '—';
  if (typeof value === 'string') return value;
  if (format === 'percent') return percentFormat(locale).format(value);
  return format === 'decimal' ? decimalFormat(locale).format(value) : String(value);
}

export const periodLabel = ({ period }: { period: { from: string; to: string } }, locale: Locale) =>
  translate(periodRange(formatCivilDay(period.from, locale), formatCivilDay(period.to, locale)), locale);

export const seriesStartLabel = ({ period }: AdminReport): Message =>
  period.granularity === 'day' ? text.day : text.weekStart;

export const seriesTitle = ({ period }: AdminReport): Message =>
  period.granularity === 'day' ? text.perDay : text.perWeek;

export const isEmptyReport = ({ appointments, exams }: AdminReport) => appointments.total + exams.total === 0;

export const reportFileName = ({ period }: AdminReport, format: ReportFormat, locale: Locale) =>
  `${translate(reportFileStem(period.from, period.to), locale)}.${format}`;
