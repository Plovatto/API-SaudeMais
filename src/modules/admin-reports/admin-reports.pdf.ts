import { BRAND } from '../../lib/brand.js';
import type { Locale } from '../../lib/locale.js';
import { translator } from '../../lib/messages.js';
import { openPdf, PDF_COLORS, PDF_MARGIN, printable, type PdfColumn } from '../../lib/pdf.js';
import { clinicDateTime, formatCivilDay } from '../../lib/time.js';
import {
  BREAKDOWNS,
  type CellFormat,
  type ExportInsights,
  formatCell,
  isEmptyReport,
  periodLabel,
  RANKINGS,
  columnTotals,
  SERIES_COLUMNS,
  seriesStartLabel,
  seriesTitle,
  seriesTotal,
  SUMMARY_KINDS,
  SUMMARY_LINES,
} from './admin-reports.export.js';
import { pageFooter, reportText } from './admin-reports.messages.js';
import type { AdminReport } from './admin-reports.model.js';

const COLUMN_PADDING = 10;

const SAMPLES: Record<CellFormat, string> = {
  count: '000000',
  percent: '000,0%',
  decimal: '000,0',
  text: 'Dra. Beatriz Lima Ferreira Souza',
};

export function renderReportPdf(
  report: AdminReport,
  insights: ExportInsights,
  generatedAt: Date,
  locale: Locale,
): Promise<Buffer> {
  const t = translator(locale);
  const title = t(reportText.title);
  const total = t(reportText.total);
  const { doc, width, pair, header, keepSpace, table, finish } = openPdf({
    Title: title,
    Subject: periodLabel(report, locale),
  });

  const footer = (page: number, pages: number) => `${BRAND} · ${title} · ${t(pageFooter(page, pages))}`;

  const fittedColumns = (labels: string[], widest: string[]): PdfColumn[] => {
    const natural = labels.map(
      (label, index) =>
        Math.max(
          doc.font('Helvetica-Bold').fontSize(8).widthOfString(label),
          doc.font('Helvetica-Bold').fontSize(9).widthOfString(widest[index] ?? ''),
        ) + COLUMN_PADDING,
    );
    const scale = width / natural.reduce((sum, size) => sum + size, 0);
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

  header(t(reportText.subtitle));
  doc.font('Helvetica-Bold').fontSize(14).fillColor(PDF_COLORS.ink).text(printable(title.toUpperCase()));
  doc.moveDown(0.4);
  pair(t(reportText.period), periodLabel(report, locale));
  pair(t(reportText.generatedAt), clinicDateTime(locale).format(generatedAt));
  doc.moveDown(0.8);

  if (isEmptyReport(report)) {
    doc.font('Helvetica').fontSize(10).fillColor(PDF_COLORS.mute).text(printable(t(reportText.empty)));
    return finish(footer);
  }

  heading(t(reportText.summary));
  table(
    fittedColumns(
      [t(reportText.indicator), ...SUMMARY_KINDS.map(({ label }) => t(label))],
      [t(reportText.cancelledByAdmin), ...SUMMARY_KINDS.map(() => '000000')],
    ),
    SUMMARY_LINES.map(({ label, value, percent }) => [
      t(label),
      ...SUMMARY_KINDS.map((kind) => formatCell(value(kind.of(report)), percent ? 'percent' : 'count', locale)),
    ]),
  );
  doc.moveDown(0.6);

  heading(t(seriesTitle(report)));
  table(
    fittedColumns(
      [t(seriesStartLabel(report)), ...SERIES_COLUMNS.map(({ label }) => t(label))],
      ['00/00/0000', ...SERIES_COLUMNS.map(() => '000000')],
    ),
    report.series.map((bucket) => [
      formatCivilDay(bucket.start, locale),
      ...SERIES_COLUMNS.map(({ key }) => ({ text: String(bucket[key]), bold: key === 'total' })),
    ]),
    [total, ...SERIES_COLUMNS.map(({ key }) => String(seriesTotal(report, key)))],
  );

  for (const ranking of RANKINGS) {
    const items = ranking.of(report);
    if (items.length === 0) continue;
    doc.moveDown(0.6);
    heading(t(ranking.heading));
    table(
      [
        { label: t(ranking.label), x: PDF_MARGIN + 4, width: width - 100 },
        { label: t(reportText.bookings), x: PDF_MARGIN + width - 90, width: 86, align: 'right' },
      ],
      items.map(({ name, total: amount }) => [name, String(amount)]),
    );
  }

  for (const { heading: section, label, labels, formats, of, complete } of BREAKDOWNS) {
    const rows = of(insights, locale);
    if (rows.length === 0) continue;
    doc.moveDown(0.6);
    heading(t(section));
    table(
      fittedColumns(
        [t(label), ...labels.map(t)],
        ['Dra. Beatriz Lima Ferreira', ...formats.map((format) => SAMPLES[format])],
      ),
      rows.map(({ name, values }) => [name, ...values.map((value, index) => formatCell(value, formats[index] ?? 'count', locale))]),
      complete ? [total, ...columnTotals(rows).map(String)] : undefined,
    );
  }

  return finish(footer);
}
