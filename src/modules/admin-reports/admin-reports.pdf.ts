import { BRAND } from '../../lib/brand.js';
import type { Locale } from '../../lib/locale.js';
import { translator } from '../../lib/messages.js';
import { openPdf, PDF_COLORS, PDF_MARGIN, printable } from '../../lib/pdf.js';
import { clinicDateTime, formatCivilDay } from '../../lib/time.js';
import {
  BREAKDOWNS,
  type CellFormat,
  type ExportInsights,
  formatCell,
  HEADLINES,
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

const SECTION_GAP = 24;
const SECTION_ROOM = 96;
const NAME_SAMPLE = 'Dra. Beatriz Lima Ferreira';
const COUNT_SAMPLE = '00000';

const SAMPLES: Record<Exclude<CellFormat, 'text'>, string> = {
  count: COUNT_SAMPLE,
  percent: '000,0%',
  decimal: '000,0',
};

const longest = (rows: string[][], column: number) =>
  rows.reduce((widest, row) => {
    const value = row[column] ?? '';
    return value.length > widest.length ? value : widest;
  }, '');

export function renderReportPdf(
  report: AdminReport,
  insights: ExportInsights,
  generatedAt: Date,
  locale: Locale,
): Promise<Buffer> {
  const t = translator(locale);
  const title = t(reportText.title);
  const total = t(reportText.total);
  const { doc, width, pair, letterhead, figures, fitColumns, keepSpace, table, finish } = openPdf({
    Title: title,
    Subject: periodLabel(report, locale),
  });

  const footer = (page: number, pages: number) => `${BRAND} · ${title} · ${t(pageFooter(page, pages))}`;

  const section = (text: string) => {
    keepSpace(SECTION_GAP + SECTION_ROOM);
    if (doc.y > PDF_MARGIN) doc.y += SECTION_GAP;
    const top = doc.y;
    doc.rect(PDF_MARGIN, top + 1, 3, 11).fill(PDF_COLORS.brand);
    doc.font('Helvetica-Bold').fontSize(11.5).fillColor(PDF_COLORS.ink).text(printable(text), PDF_MARGIN + 10, top, { width: width - 10 });
    doc.x = PDF_MARGIN;
    doc.y += 6;
  };

  letterhead({ detail: t(reportText.subtitle), kind: t(reportText.sheet), meta: periodLabel(report, locale) });
  doc.font('Helvetica-Bold').fontSize(18).fillColor(PDF_COLORS.ink).text(printable(title));
  doc.moveDown(0.3);
  pair(t(reportText.period), periodLabel(report, locale));
  pair(t(reportText.generatedAt), clinicDateTime(locale).format(generatedAt));

  if (isEmptyReport(report)) {
    doc.moveDown(1.2);
    doc.font('Helvetica').fontSize(10).fillColor(PDF_COLORS.mute).text(printable(t(reportText.empty)));
    return finish(footer);
  }

  doc.y += 18;
  figures(HEADLINES.map(({ label, of }) => [t(label), String(of(report))]));

  section(t(reportText.summary));
  table(
    fitColumns([
      { label: t(reportText.indicator), sample: t(reportText.cancelledByAdmin), flexible: true },
      ...SUMMARY_KINDS.map(({ label }) => ({ label: t(label), sample: COUNT_SAMPLE })),
    ]),
    SUMMARY_LINES.map(({ label, value, percent }) => [
      { text: t(label), bold: label === reportText.total },
      ...SUMMARY_KINDS.map((kind) => ({
        text: formatCell(value(kind.of(report)), percent ? 'percent' : 'count', locale),
        bold: label === reportText.total,
      })),
    ]),
    { compact: true },
  );

  section(t(seriesTitle(report)));
  table(
    fitColumns([
      { label: t(seriesStartLabel(report)), sample: '00/00/0000' },
      ...SERIES_COLUMNS.map(({ label }) => ({ label: t(label), sample: COUNT_SAMPLE })),
    ]),
    report.series.map((bucket) => [
      formatCivilDay(bucket.start, locale),
      ...SERIES_COLUMNS.map(({ key }) => ({ text: String(bucket[key]), bold: key === 'total' })),
    ]),
    { total: [total, ...SERIES_COLUMNS.map(({ key }) => String(seriesTotal(report, key)))], compact: true },
  );

  for (const ranking of RANKINGS) {
    const items = ranking.of(report);
    if (items.length === 0) continue;
    const top = Math.max(1, ...items.map(({ total: amount }) => amount));
    section(t(ranking.heading));
    table(
      fitColumns([
        { label: t(ranking.label), sample: NAME_SAMPLE, flexible: true },
        { label: '', sample: NAME_SAMPLE, flexible: true },
        { label: t(reportText.bookings), sample: COUNT_SAMPLE },
      ]),
      items.map(({ name, total: amount }) => [name, { text: '', bar: amount / top }, String(amount)]),
      { compact: true },
    );
  }

  for (const { heading, label, labels, formats, of, complete } of BREAKDOWNS) {
    const rows = of(insights, locale);
    if (rows.length === 0) continue;
    const cells = rows.map(({ name, values }) => [
      name,
      ...values.map((value, index) => formatCell(value, formats[index] ?? 'count', locale)),
    ]);
    section(t(heading));
    table(
      fitColumns([
        { label: t(label), sample: longest(cells, 0), flexible: true },
        ...labels.map((column, index) => {
          const format = formats[index] ?? 'count';
          const text = format === 'text';
          const sample = text ? longest(cells, index + 1) : SAMPLES[format];
          return { label: t(column), sample, flexible: text, ...(text ? { align: 'left' as const } : {}) };
        }),
      ]),
      cells,
      { total: complete ? [total, ...columnTotals(rows).map(String)] : undefined, compact: true },
    );
  }

  return finish(footer);
}
