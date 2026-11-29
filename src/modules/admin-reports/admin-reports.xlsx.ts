import writeXlsxFile, { type Cell, type Row, type Sheet } from 'write-excel-file/node';
import { BRAND_COLOR } from '../../lib/brand.js';
import { clinicDateTime } from '../../lib/time.js';
import {
  BREAKDOWNS,
  type ExportInsights,
  periodLabel,
  RANKINGS,
  REPORT_TITLE,
  SERIES_COLUMNS,
  seriesStartLabel,
  seriesTitle,
  SUMMARY_KINDS,
  SUMMARY_LINES,
} from './admin-reports.export.js';
import type { AdminReport } from './admin-reports.model.js';

const PERCENT = '0.0%';
const DATE = 'dd/mm/yyyy';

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

const totalRow = (rows: Row[]): Row => [
  'Total',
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

const sectionRows = ({ title, labels, rows, total }: Section): Row[] => [
  [{ value: title, fontWeight: 'bold', fontSize: 12, height: 28, alignVertical: 'bottom' }],
  headerRow(labels),
  ...rows.map((row) => styleRow(row, false)),
  ...(total && rows.length > 0 ? [styleRow(totalRow(rows), true)] : []),
  [],
];

const sheetDate = (date: string) => new Date(`${date}T00:00:00Z`);

const summaryCell = (amount: number | null, percent = false): Cell =>
  amount === null ? null : { value: amount, type: Number, ...(percent && { format: PERCENT }) };

export function renderReportXlsx(report: AdminReport, insights: ExportInsights, generatedAt: Date): Promise<Buffer> {
  const sections: Section[] = [
    {
      title: 'Resumo',
      labels: ['Indicador', ...SUMMARY_KINDS.map(({ label }) => label)],
      rows: SUMMARY_LINES.map(({ label, value, percent }) => [
        label,
        ...SUMMARY_KINDS.map((kind) => summaryCell(value(kind.of(report)), percent)),
      ]),
      total: false,
    },
    {
      title: seriesTitle(report),
      labels: [seriesStartLabel(report), ...SERIES_COLUMNS.map(({ label }) => label)],
      rows: report.series.map((bucket) => [
        { value: sheetDate(bucket.start), type: Date, format: DATE },
        ...SERIES_COLUMNS.map(({ key }) => ({ value: bucket[key], type: Number })),
      ]),
      total: true,
    },
    ...RANKINGS.map(({ heading, label, of }) => ({
      title: heading,
      labels: [label, 'Agendamentos'],
      rows: of(report).map(({ name, total }): Row => [name, { value: total, type: Number }]),
      total: false,
    })),
    ...BREAKDOWNS.map(({ heading, label, labels, of, complete }) => ({
      title: heading,
      labels: [label, ...labels],
      rows: of(insights).map(({ name, values }): Row => [name, ...values.map((value) => ({ value, type: Number }))]),
      total: complete,
    })),
  ];
  const width = Math.max(...sections.map(({ labels }) => labels.length));
  const sheet: Sheet<Buffer> = {
    sheet: 'Relatório',
    data: [
      [{ value: REPORT_TITLE, fontWeight: 'bold', fontSize: 14, textColor: BRAND_COLOR, height: 28, alignVertical: 'center' }],
      [{ value: 'Período', textColor: MUTE }, { value: periodLabel(report), fontWeight: 'bold' }],
      [{ value: 'Gerado em', textColor: MUTE }, { value: clinicDateTime.format(generatedAt), fontWeight: 'bold' }],
      ...sections.flatMap(sectionRows),
    ],
    columns: [{ width: 34 }, ...Array.from({ length: width - 1 }, () => ({ width: 15 }))],
  };
  return writeXlsxFile([sheet]).toBuffer();
}
