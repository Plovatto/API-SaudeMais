import { z } from 'zod';
import { perLocale, type Locale } from '../../../lib/locale.js';
import { formatCivilDay } from '../../../lib/time.js';
import { MAX_REPORT_DAYS, shareOf } from '../../admin-reports/admin-reports.model.js';
import type { AssistantCard } from '../assistant.cards.js';
import { MAX_SUGGESTIONS } from '../assistant.model.js';
import type { ToolContext, ToolOutcome, ToolRegistry } from '../assistant.tools.js';
import { untrusted } from '../assistant.untrusted.js';
import {
  applyPeriodCard,
  chartCard,
  dimensionLabel,
  drillDowns,
  fill,
  labelOf,
  metricCard,
  metricLabel,
  periodText,
  tableCard,
  type ChartSeries,
  type TableColumn,
} from './reports.cards.js';
import type { ReportsSource } from './reports.data.js';
import {
  breakdownOf,
  deltaOf,
  dimensions,
  isTimeDimension as isTime,
  metricKeys,
  metricOf,
  partsFor,
  percentOf,
  reportParts,
  seriesOf,
  supportedDimensions,
  type BreakdownRow,
  type Dimension,
  type MetricKey,
  type ReportPart,
  type ReportsData,
} from './reports.metrics.js';
import { periodArgs, periodProblem, precedingPeriod, todayIn, type Period } from './reports.periods.js';

export const MAX_RANKED = 10;
export const PEAK_ROWS = 10;

const area = { roles: ['admin'], modes: ['reports'] } as const;

const metricArg = z
  .enum(metricKeys)
  .describe(
    'Metric key. appointments_* count only appointments; exams_* only exams; bookings_* both kinds and have a time series. Rates and occupancy are percentages from 0 to 100.',
  );
const dimensionArg = z
  .enum(dimensions)
  .describe(
    'Group by specialty, exam_type, unit or doctor, or along time by day (periods up to 62 days) or week (7-day blocks from the first day of the period).',
  );

const TOP_NOTE =
  'When the answer has a top number, only the rows with the most bookings, up to that number, are available: say so, and a row missing from the other period comes back with previous null because it was outside that list.';

const textOf = (period: Period, locale: Locale) => periodText(period, locale);

function periodError(periods: readonly Period[], now: Date): ToolOutcome | null {
  const today = todayIn(now);
  for (const period of periods) {
    const reason = periodProblem(period, today);
    if (reason) return { response: { error: 'invalid_period', reason, period, today, maxDays: MAX_REPORT_DAYS } };
  }
  return null;
}

type Rows = { rows: BreakdownRow[]; top?: number | undefined } | { error: string };

function rowsOf(metric: MetricKey, by: Dimension, data: ReportsData, locale: Locale): Rows {
  if (!isTime(by)) return breakdownOf(metric, by, data) ?? { error: 'unsupported_breakdown' };
  const series = seriesOf(metric, data, by);
  if ('error' in series) return series;
  return { rows: series.points.map((point) => ({ ...point, label: formatCivilDay(point.key, locale) })) };
}

const modelLabel = (by: Dimension, label: string) => (by === 'doctor' ? untrusted(label) : label);

const byValue = (a: BreakdownRow, b: BreakdownRow) => (b.value ?? -Infinity) - (a.value ?? -Infinity);

const pointsOf = (rows: readonly BreakdownRow[]) =>
  rows.flatMap(({ label, value }) => (value === null ? [] : [{ label, value }]));

function unsupported(metric: MetricKey, by: Dimension, locale: Locale): ToolOutcome {
  return {
    response: { error: 'unsupported_breakdown', metric, by, supported: supportedDimensions(metric) },
    suggestions: drillDowns(metric, locale, by).slice(0, MAX_SUGGESTIONS),
  };
}

const titleWithTop = (title: string, top: number | undefined, locale: Locale) =>
  top === undefined ? title : `${title} · ${fill(labelOf('topOnly', locale), { count: String(top) })}`;

function comparisonChart(
  metric: MetricKey,
  current: { period: Period; data: ReportsData },
  previous: { period: Period; data: ReportsData },
  locale: Locale,
): AssistantCard | null {
  const { part, format } = metricOf(metric);
  const granularity = current.data[part].period.granularity;
  if (previous.data[part].period.granularity !== granularity) return null;
  const now = seriesOf(metric, current.data, granularity);
  const before = seriesOf(metric, previous.data, granularity);
  if ('error' in now || 'error' in before || now.points.length !== before.points.length) return null;
  const labels = now.points.map((point) => formatCivilDay(point.key, locale));
  const series: ChartSeries[] = [
    { period: current.period, points: now.points },
    { period: previous.period, points: before.points },
  ].map(({ period, points }) => ({
    label: textOf(period, locale),
    points: pointsOf(points.map((point, index) => ({ ...point, label: labels[index] ?? point.label }))),
  }));
  return chartCard(metricLabel(metric, locale), 'line', format, series);
}

export function registerReportTools(tools: ToolRegistry, source: ReportsSource): ToolRegistry {
  const load = (period: Period, { now, locale }: ToolContext, parts: readonly ReportPart[]) =>
    source.load(period, now, locale, parts);

  return tools
    .register({
      name: 'compare_metric',
      description:
        'Get one metric for a period compared with another period. Without previous, compares with the same number of days right before current. Shows a metric card (and a chart overlaying both periods, day by day or week by week from their first day, when the metric has a time series and both periods have the same length).',
      args: z.object({
        metric: metricArg,
        current: periodArgs.describe('Period to measure (from and to are YYYY-MM-DD, both included).'),
        previous: periodArgs.optional().describe('Period to compare with; defaults to the preceding period of equal length.'),
      }),
      ...area,
      run: async ({ metric, current, previous = precedingPeriod(current) }, context) => {
        const error = periodError([current, previous], context.now);
        if (error) return error;
        const { locale } = context;
        const parts = partsFor(metric);
        const [now, before] = await Promise.all([load(current, context, parts), load(previous, context, parts)]);
        const { format, better, value: read } = metricOf(metric);
        const value = read(now);
        const prior = read(before);
        const delta = value !== null && prior !== null ? deltaOf(value, prior) : null;
        const response = {
          metric,
          format,
          better,
          current: { ...current, value },
          previous: { ...previous, value: prior },
          delta,
        };
        if (value === null) return { response: { ...response, note: 'no_data' } };
        const chart = comparisonChart(metric, { period: current, data: now }, { period: previous, data: before }, locale);
        return {
          response,
          cards: [
            metricCard({ metric, current: { ...current, value }, previous: { ...previous, value: prior }, delta, locale }),
            ...(chart ? [chart] : []),
            applyPeriodCard(current, locale),
          ],
        };
      },
    })
    .register({
      name: 'breakdown',
      description:
        `Split one metric of a period by specialty, exam type, unit, doctor, day or week, optionally comparing each row with another period (days and weeks are matched by position, so compare periods of the same length). Shows a table and a chart. ${TOP_NOTE}`,
      args: z.object({
        metric: metricArg,
        by: dimensionArg,
        ...periodArgs.shape,
        compareTo: periodArgs.optional().describe('Optional period to compare each row with.'),
      }),
      ...area,
      run: async ({ metric, by, from, to, compareTo }, context) => {
        if (!supportedDimensions(metric).includes(by)) return unsupported(metric, by, context.locale);
        const period = { from, to };
        const error = periodError(compareTo ? [period, compareTo] : [period], context.now);
        if (error) return error;
        const { locale } = context;
        const parts = partsFor(metric, by);
        const [data, before] = await Promise.all([
          load(period, context, parts),
          compareTo ? load(compareTo, context, parts) : Promise.resolve(null),
        ]);
        const current = rowsOf(metric, by, data, locale);
        if ('error' in current) return { response: { error: current.error, metric, by } };
        const prior = before ? rowsOf(metric, by, before, locale) : null;
        if (prior && 'error' in prior) return { response: { error: prior.error, metric, by } };
        const previousOf = prior ? previousLookup(by, prior.rows) : null;
        const rows = isTime(by) ? current.rows : [...current.rows].sort(byValue);
        const { format } = metricOf(metric);
        const compared = rows.map((row, index) => {
          if (!previousOf) return { label: row.label, value: row.value };
          const previous = previousOf(row, index);
          const change = row.value !== null && previous !== null ? deltaOf(row.value, previous) : null;
          return { label: row.label, value: row.value, previous, change };
        });
        const columns: TableColumn[] = [
          { key: 'label', label: dimensionLabel(by, locale) },
          { key: 'value', label: textOf(period, locale), format },
          ...(compareTo && prior
            ? [
                { key: 'previous', label: textOf(compareTo, locale), format },
                { key: 'change', label: labelOf('change', locale), format },
                { key: 'changePercent', label: labelOf('changePercent', locale), format: 'percent' as const },
              ]
            : []),
        ];
        const series: ChartSeries[] = [{ label: textOf(period, locale), points: pointsOf(rows) }];
        if (compareTo && prior) {
          const points = compared.flatMap(({ label, previous }) =>
            typeof previous === 'number' ? [{ label, value: previous }] : [],
          );
          series.push({ label: textOf(compareTo, locale), points });
        }
        const title = titleWithTop(
          `${metricLabel(metric, locale)} ${labelOf('by', locale)} ${dimensionLabel(by, locale).toLowerCase()}`,
          current.top,
          locale,
        );
        return {
          response: {
            metric,
            by,
            format,
            period,
            ...(compareTo && { compareTo }),
            top: current.top ?? null,
            rows: compared.map((row) => ({ ...row, label: modelLabel(by, row.label) })),
          },
          cards: [
            tableCard(
              title,
              columns,
              compared.map(({ label, value, previous, change }) => ({
                label,
                value,
                ...(previousOf && {
                  previous: previous ?? null,
                  change: change?.absolute ?? null,
                  changePercent: change?.percent ?? null,
                }),
              })),
            ),
            chartCard(title, isTime(by) ? 'line' : 'bar', format, series),
            applyPeriodCard(period, locale),
          ],
        };
      },
    })
    .register({
      name: 'rank',
      description:
        `Rank the specialties, exam types, units, doctors, days or weeks of a period by one metric, highest (desc) or lowest (asc) first. Shows a bar chart. ${TOP_NOTE}`,
      args: z.object({
        metric: metricArg,
        by: dimensionArg,
        ...periodArgs.shape,
        order: z.enum(['desc', 'asc']).default('desc'),
        limit: z.int().min(1).max(MAX_RANKED).default(5),
      }),
      ...area,
      run: async ({ metric, by, from, to, order, limit }, context) => {
        if (!supportedDimensions(metric).includes(by)) return unsupported(metric, by, context.locale);
        const period = { from, to };
        const error = periodError([period], context.now);
        if (error) return error;
        const { locale } = context;
        const result = rowsOf(metric, by, await load(period, context, partsFor(metric, by)), locale);
        if ('error' in result) return { response: { error: result.error, metric, by } };
        const sorted = result.rows.filter((row) => row.value !== null).sort(byValue);
        const rows = (order === 'desc' ? sorted : sorted.reverse()).slice(0, limit);
        const { format } = metricOf(metric);
        const title = titleWithTop(
          `${metricLabel(metric, locale)} ${labelOf('by', locale)} ${dimensionLabel(by, locale).toLowerCase()} · ${labelOf(order === 'desc' ? 'top' : 'bottom', locale)}`,
          result.top,
          locale,
        );
        return {
          response: {
            metric,
            by,
            format,
            period,
            order,
            top: result.top ?? null,
            rows: rows.map(({ label, value }) => ({ label: modelLabel(by, label), value })),
          },
          cards: [chartCard(title, 'bar', format, [{ label: textOf(period, locale), points: pointsOf(rows) }])],
        };
      },
    })
    .register({
      name: 'peak_demand',
      description:
        'Find the busiest weekdays and start hours of a period (bookings not cancelled or expired, São Paulo time). Shows a table.',
      args: periodArgs,
      ...area,
      run: async (period, context) => {
        const error = periodError([period], context.now);
        if (error) return error;
        const { locale } = context;
        const { insights } = await load(period, context, ['insights']);
        return peakDemand(insights.heatmap, period, locale);
      },
    })
    .register({
      name: 'overview',
      description:
        'Get every metric of a period at once, as plain numbers for you to read (no card). Use it to find what to look at before comparing.',
      args: periodArgs,
      ...area,
      run: async (period, context) => {
        const error = periodError([period], context.now);
        if (error) return error;
        const data = await load(period, context, reportParts);
        return {
          response: {
            period,
            granularity: data.report.period.granularity,
            metrics: Object.fromEntries(metricKeys.map((key) => [key, metricOf(key).value(data)])),
          },
        };
      },
    });
}

function previousLookup(by: Dimension, rows: readonly BreakdownRow[]): (row: BreakdownRow, index: number) => number | null {
  if (isTime(by)) return (_row: BreakdownRow, index: number) => rows[index]?.value ?? null;
  const byKey = new Map(rows.map((row) => [row.key, row.value]));
  return (row: BreakdownRow) => byKey.get(row.key) ?? null;
}

type Heatmap = ReportsData['insights']['heatmap'];

const weekdayFormat = perLocale((tag) => new Intl.DateTimeFormat(tag, { weekday: 'long', timeZone: 'UTC' }));

const weekdayName = (weekday: number, locale: Locale) => weekdayFormat(locale).format(new Date(Date.UTC(2024, 0, weekday)));

const hourLabel = (hour: number) => `${String(hour).padStart(2, '0')}:00`;

function totalsBy(heatmap: Heatmap, key: 'weekday' | 'hour') {
  const totals = new Map<number, number>();
  for (const cell of heatmap) totals.set(cell[key], (totals.get(cell[key]) ?? 0) + cell.total);
  return [...totals].map(([value, total]) => ({ [key]: value, total })).sort((a, b) => b.total - a.total);
}

export function peakDemand(heatmap: Heatmap, period: Period, locale: Locale): ToolOutcome {
  const total = heatmap.reduce((sum, cell) => sum + cell.total, 0);
  const peaks = [...heatmap]
    .sort((a, b) => b.total - a.total || a.weekday - b.weekday || a.hour - b.hour)
    .slice(0, PEAK_ROWS);
  return {
    response: {
      period,
      bookings: total,
      peaks: peaks.map(({ weekday, hour, total: count }) => ({ weekday, hour, total: count })),
      byWeekday: totalsBy(heatmap, 'weekday'),
      byHour: totalsBy(heatmap, 'hour').slice(0, 5),
    },
    cards: [
      tableCard(
        `${labelOf('peakDemand', locale)} · ${textOf(period, locale)}`,
        [
          { key: 'weekday', label: labelOf('weekday', locale) },
          { key: 'hour', label: labelOf('hour', locale) },
          { key: 'bookings', label: labelOf('bookings', locale), format: 'count' },
          { key: 'share', label: labelOf('share', locale), format: 'percent' },
        ],
        peaks.map(({ weekday, hour, total: count }) => ({
          weekday: weekdayName(weekday, locale),
          hour: hourLabel(hour),
          bookings: count,
          share: percentOf(shareOf(count, total)),
        })),
      ),
      applyPeriodCard(period, locale),
    ],
  };
}
