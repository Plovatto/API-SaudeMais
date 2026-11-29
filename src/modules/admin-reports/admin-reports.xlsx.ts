import writeXlsxFile, { type Cell, type Row, type Sheet } from 'write-excel-file/node';
import { BRAND_COLOR } from '../../lib/brand.js';
import type { Locale } from '../../lib/locale.js';
import { translator, type Message } from '../../lib/messages.js';
import { clinicDateTime } from '../../lib/time.js';
import {
  BREAKDOWNS,
  type CellFormat,
  type CellValue,
  type ExportInsights,
  periodLabel,
  RANKINGS,
  SERIES_COLUMNS,
  seriesStartLabel,
  seriesTitle,
  SUMMARY_KINDS,
  SUMMARY_LINES,
} from './admin-reports.export.js';
import { reportText } from './admin-reports.messages.js';
import type { AdminReport } from './admin-reports.model.js';

const PERCENT = '0.0%';
const DECIMAL = '0.0';
const DATE: Message = { pt: 'dd/mm/yyyy', en: 'mm/dd/yyyy' };

const LINE = '#e3e9e9';
const MUTE = '#637372';
const BAND = '#edf4f4';

const alignOf = (index: number) => (index === 0 ? 'left' : 'right');

const valueOf = (cell: Cell) => (cell !== null && typeof cell === 'object' && 'value' in cell ? cell.value : cell);

const headerRow = (labels: string[]): Row =>
  labels.map((value, index) => ({
    value,
    fontWeight: 'bold',
    textColor: '#ffffff',
    backgroundColor: BRAND_COLOR,
    height: 24,
    alignVertical: 'center',
    align: alignOf(index),
  }));

const styleRow = (row: Row, total: boolean): Row =>
  row.map((cell, index) => ({
    ...(cell !== null && typeof cell === 'object' && 'value' in cell ? cell : { value: cell ?? '—' }),
    height: 20,
    alignVertical: 'center',
    align: alignOf(index),
    ...(total
      ? { fontWeight: 'bold', backgroundColor: BAND, topBorderColor: BRAND_COLOR, topBorderStyle: 'thin' }
      : { bottomBorderColor: LINE, bottomBorderStyle: 'thin' }),
  }) as Cell);

const totalRow = (rows: Row[], label: string): Row => [
  label,
  ...rows
    .reduce<number[]>(
      (sums, row) =>
        row.slice(1).map((cell, index) => {
          const value = valueOf(cell);
          return (sums[index] ?? 0) + (typeof value === 'number' ? value : 0);
        }),
      [],
    )
    .map((value) => ({ value, type: Number })),
];

interface Section {
  title: string;
  labels: string[];
  rows: Row[];
  total: boolean;
}

const sectionRows =
  (totalLabel: string) =>
  ({ title, labels, rows, total }: Section): Row[] => [
    [{ value: title, fontWeight: 'bold', fontSize: 12, height: 28, alignVertical: 'bottom' }],
    headerRow(labels),
    ...rows.map((row) => styleRow(row, false)),
    ...(total && rows.length > 0 ? [styleRow(totalRow(rows, totalLabel), true)] : []),
    [],
  ];

const sheetDate = (date: string) => new Date(`${date}T00:00:00Z`);

const NUMBER_FORMATS: Partial<Record<CellFormat, string>> = { percent: PERCENT, decimal: DECIMAL };

const breakdownCell = (value: CellValue, format: CellFormat): Cell => {
  if (value === null) return null;
  if (typeof value === 'string') return { value, wrap: true };
  const numberFormat = NUMBER_FORMATS[format];
  return { value, type: Number, ...(numberFormat && { format: numberFormat }) };
};

export function renderReportXlsx(
  report: AdminReport,
  insights: ExportInsights,
  generatedAt: Date,
  locale: Locale,
): Promise<Buffer> {
  const t = translator(locale);
  const sections: Section[] = [
    {
      title: t(reportText.summary),
      labels: [t(reportText.indicator), ...SUMMARY_KINDS.map(({ label }) => t(label))],
      rows: SUMMARY_LINES.map(({ label, value, percent }) => [
        t(label),
        ...SUMMARY_KINDS.map((kind) => breakdownCell(value(kind.of(report)), percent ? 'percent' : 'count')),
      ]),
      total: false,
    },
    {
      title: t(seriesTitle(report)),
      labels: [t(seriesStartLabel(report)), ...SERIES_COLUMNS.map(({ label }) => t(label))],
      rows: report.series.map((bucket) => [
        { value: sheetDate(bucket.start), type: Date, format: t(DATE) },
        ...SERIES_COLUMNS.map(({ key }) => ({ value: bucket[key], type: Number })),
      ]),
      total: true,
    },
    ...RANKINGS.map(({ heading, label, of }) => ({
      title: t(heading),
      labels: [t(label), t(reportText.bookings)],
      rows: of(report).map(({ name, total }): Row => [name, { value: total, type: Number }]),
      total: false,
    })),
    ...BREAKDOWNS.map(({ heading, label, labels, formats, of, complete }) => ({
      title: t(heading),
      labels: [t(label), ...labels.map(t)],
      rows: of(insights, locale).map(
        ({ name, values }): Row => [name, ...values.map((value, index) => breakdownCell(value, formats[index] ?? 'count'))],
      ),
      total: complete,
    })),
  ];
  const width = Math.max(...sections.map(({ labels }) => labels.length));
  const sheet: Sheet<Buffer> = {
    sheet: t(reportText.sheet),
    data: [
      [{ value: t(reportText.title), fontWeight: 'bold', fontSize: 14, textColor: BRAND_COLOR, height: 28, alignVertical: 'center' }],
      [{ value: t(reportText.period), textColor: MUTE }, { value: periodLabel(report, locale), fontWeight: 'bold' }],
      [
        { value: t(reportText.generatedAt), textColor: MUTE },
        { value: clinicDateTime(locale).format(generatedAt), fontWeight: 'bold' },
      ],
      ...sections.flatMap(sectionRows(t(reportText.total))),
    ],
    columns: [{ width: 34 }, ...Array.from({ length: width - 1 }, () => ({ width: 15 }))],
  };
  return writeXlsxFile([sheet]).toBuffer();
}
