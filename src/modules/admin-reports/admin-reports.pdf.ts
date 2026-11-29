import { BRAND } from '../../lib/brand.js';
import { openPdf, PDF_COLORS, PDF_MARGIN, printable, type PdfColumn } from '../../lib/pdf.js';
import { clinicDateTime } from '../../lib/time.js';
import {
  BREAKDOWNS,
  civilDayLabel,
  type ExportInsights,
  EMPTY_REPORT,
  isEmptyReport,
  percentFormat,
  periodLabel,
  RANKINGS,
  REPORT_TITLE,
  columnTotals,
  SERIES_COLUMNS,
  seriesStartLabel,
  seriesTitle,
  seriesTotal,
  SUMMARY_KINDS,
  SUMMARY_LINES,
} from './admin-reports.export.js';
import type { AdminReport } from './admin-reports.model.js';

const COLUMN_PADDING = 10;

const footer = (page: number, pages: number) => `${BRAND} · ${REPORT_TITLE} · Página ${page} de ${pages}`;

export function renderReportPdf(report: AdminReport, insights: ExportInsights, generatedAt: Date): Promise<Buffer> {
  const { doc, width, pair, header, keepSpace, table, finish } = openPdf({
    Title: REPORT_TITLE,
    Subject: periodLabel(report),
  });

  const fittedColumns = (labels: string[], widest: string[]): PdfColumn[] => {
    const natural = labels.map(
      (label, index) =>
        Math.max(
          doc.font('Helvetica-Bold').fontSize(8).widthOfString(label),
          doc.font('Helvetica-Bold').fontSize(9).widthOfString(widest[index] ?? ''),
        ) + COLUMN_PADDING,
    );
    const scale = width / natural.reduce((total, size) => total + size, 0);
    let x = PDF_MARGIN;
    return labels.map((label, index) => {
      const size = (natural[index] ?? 0) * scale;
      const column: PdfColumn = { label, x: x + 4, width: size - 8, align: index === 0 ? 'left' : 'right' };
      x += size;
      return column;
    });
  };

  const heading = (text: string) => {
    keepSpace(80);
    doc.font('Helvetica-Bold').fontSize(11).fillColor(PDF_COLORS.ink).text(printable(text), PDF_MARGIN, doc.y);
    doc.moveDown(0.5);
  };

  header('Administração da clínica');
  doc.font('Helvetica-Bold').fontSize(14).fillColor(PDF_COLORS.ink).text(printable(REPORT_TITLE.toUpperCase()));
  doc.moveDown(0.4);
  pair('Período', periodLabel(report));
  pair('Gerado em', clinicDateTime.format(generatedAt));
  doc.moveDown(0.8);

  if (isEmptyReport(report)) {
    doc.font('Helvetica').fontSize(10).fillColor(PDF_COLORS.mute).text(printable(EMPTY_REPORT));
    return finish(footer);
  }

  heading('Resumo');
  table(
    fittedColumns(
      ['Indicador', ...SUMMARY_KINDS.map(({ label }) => label)],
      ['Cancelados por administrador', ...SUMMARY_KINDS.map(() => '000000')],
    ),
    SUMMARY_LINES.map(({ label, value, percent }) => [
      label,
      ...SUMMARY_KINDS.map((kind) => {
        const amount = value(kind.of(report));
        return amount === null ? '—' : percent ? percentFormat.format(amount) : String(amount);
      }),
    ]),
  );
  doc.moveDown(0.6);

  heading(seriesTitle(report));
  table(
    fittedColumns(
      [seriesStartLabel(report), ...SERIES_COLUMNS.map(({ label }) => label)],
      ['00/00/0000', ...SERIES_COLUMNS.map(() => '000000')],
    ),
    report.series.map((bucket) => [
      civilDayLabel(bucket.start),
      ...SERIES_COLUMNS.map(({ key }) => ({ text: String(bucket[key]), bold: key === 'total' })),
    ]),
    ['Total', ...SERIES_COLUMNS.map(({ key }) => String(seriesTotal(report, key)))],
  );

  for (const ranking of RANKINGS) {
    const items = ranking.of(report);
    if (items.length === 0) continue;
    doc.moveDown(0.6);
    heading(ranking.heading);
    table(
      [
        { label: ranking.label, x: PDF_MARGIN + 4, width: width - 100 },
        { label: 'Agendamentos', x: PDF_MARGIN + width - 90, width: 86, align: 'right' },
      ],
      items.map(({ name, total }) => [name, String(total)]),
    );
  }

  for (const { heading: title, label, labels, of, complete } of BREAKDOWNS) {
    const rows = of(insights);
    if (rows.length === 0) continue;
    doc.moveDown(0.6);
    heading(title);
    table(
      fittedColumns([label, ...labels], ['Dra. Beatriz Lima Ferreira', ...labels.map(() => '000000')]),
      rows.map(({ name, values }) => [name, ...values.map(String)]),
      complete ? ['Total', ...columnTotals(rows).map(String)] : undefined,
    );
  }

  return finish(footer);
}
