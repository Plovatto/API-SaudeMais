import type { Locale } from '../../../lib/locale.js';
import { translate } from '../../../lib/messages.js';
import { formatCell, periodLabel } from '../../admin-reports/admin-reports.export.js';
import { reportText } from '../../admin-reports/admin-reports.messages.js';
import type { AssistantCard } from '../assistant.cards.js';
import { drillDownTexts, reportsAssistantText as text, metricLabels } from './reports.messages.js';
import {
  metricOf,
  supportedDimensions,
  type Delta,
  type Dimension,
  type MetricKey,
  type ValueFormat,
} from './reports.metrics.js';
import type { Period } from './reports.periods.js';

type CardOf<T extends AssistantCard['type']> = Extract<AssistantCard, { type: T }>;
export type ChartSeries = CardOf<'chart'>['series'][number];
export type TableColumn = CardOf<'table'>['columns'][number];
export type TableRow = CardOf<'table'>['rows'][number];

const dimensionLabels = {
  specialty: reportText.specialty,
  exam_type: reportText.examType,
  unit: reportText.unit,
  doctor: reportText.doctor,
  day: reportText.day,
  week: reportText.weekStart,
} as const;

const UNIT_SUFFIX: Partial<Record<ValueFormat, string>> = { hours: ' h', days: ' d' };

export const periodText = (period: Period, locale: Locale) => periodLabel({ period }, locale);

export const metricLabel = (metric: MetricKey, locale: Locale) => translate(metricLabels[metric], locale);

export const dimensionLabel = (dimension: Dimension, locale: Locale) => translate(dimensionLabels[dimension], locale);

export const labelOf = (key: keyof typeof text, locale: Locale) => translate(text[key], locale);

export const fill = (template: string, values: Record<string, string>) =>
  template.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? '');

export function drillDowns(metric: MetricKey, locale: Locale, except?: Dimension): string[] {
  const label = metricLabel(metric, locale);
  const cuts = supportedDimensions(metric).filter((dimension) => dimension !== except);
  if (cuts.length === 0) return [fill(translate(drillDownTexts.lastYear, locale), { label: label.toLowerCase() })];
  return cuts.map((dimension) => fill(translate(drillDownTexts.by[dimension], locale), { label }));
}

export function formatValue(value: number | null, format: ValueFormat, locale: Locale): string {
  if (value === null) return formatCell(null, 'count', locale);
  if (format === 'percent') return formatCell(value / 100, 'percent', locale);
  return `${formatCell(value, format === 'count' ? 'count' : 'decimal', locale)}${UNIT_SUFFIX[format] ?? ''}`;
}

export function applyPeriodCard(period: Period, locale: Locale): CardOf<'buttons'> {
  return {
    type: 'buttons',
    buttons: [{ label: labelOf('applyPeriod', locale), action: { type: 'apply-period', ...period } }],
  };
}

interface MetricCardInput {
  metric: MetricKey;
  current: Period & { value: number };
  previous: Period & { value: number | null };
  delta: Delta | null;
  locale: Locale;
}

export function metricCard({ metric, current, previous, delta, locale }: MetricCardInput): CardOf<'metric'> {
  const { format, better } = metricOf(metric);
  const { from, to, value } = previous;
  return {
    type: 'metric',
    title: metricLabel(metric, locale),
    format,
    value: current.value,
    current: { from: current.from, to: current.to },
    ...(value !== null && { previous: { from, to, value } }),
    ...(delta && { delta }),
    better,
  };
}

export function chartCard(
  title: string,
  kind: CardOf<'chart'>['kind'],
  format: ValueFormat,
  series: ChartSeries[],
): CardOf<'chart'> {
  return { type: 'chart', title, kind, format, series };
}

export function tableCard(title: string, columns: TableColumn[], rows: TableRow[]): CardOf<'table'> {
  return { type: 'table', title, columns, rows };
}
