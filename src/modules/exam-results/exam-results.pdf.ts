import { perLocale, type Locale } from '../../lib/locale.js';
import { translate, translator, type Message } from '../../lib/messages.js';
import { openPdf, PDF_COLORS, PDF_MARGIN, printable, type PdfColumn } from '../../lib/pdf.js';
import { clinicDateTime } from '../../lib/time.js';
import { amendedVersion, resultFileStem, resultPdfNote, resultPdfText as text } from './exam-results.messages.js';
import type { ExamResult, ResultItemView } from './exam-results.model.js';

const FLAG_COLORS = { low: '#8a5600', high: '#b3302f' };
const COLUMNS = { name: PDF_MARGIN, value: 250, reference: 360, flag: 480 };

const flagColor = (flag: ResultItemView['flag']) =>
  flag === 'normal' ? PDF_COLORS.ink : flag === 'low' ? FLAG_COLORS.low : FLAG_COLORS.high;

const numberFormat = perLocale((tag) => new Intl.NumberFormat(tag, { maximumFractionDigits: 3 }));

const formatValue = ({ value, unit }: ResultItemView, locale: Locale) =>
  `${typeof value === 'number' ? numberFormat(locale).format(value) : value}${unit ? ` ${unit}` : ''}`;

const itemColumns = (width: number, t: (message: Message) => string): PdfColumn[] => [
  { label: t(text.exam), x: COLUMNS.name + 4, width: COLUMNS.value - COLUMNS.name - 12 },
  { label: t(text.result), x: COLUMNS.value, width: COLUMNS.reference - COLUMNS.value - 8 },
  { label: t(text.reference), x: COLUMNS.reference, width: COLUMNS.flag - COLUMNS.reference - 8 },
  { label: t(text.indicator), x: COLUMNS.flag, width: PDF_MARGIN + width - COLUMNS.flag },
];

export function resultFileName(result: ExamResult, locale: Locale): string {
  return `${translate(resultFileStem(result.booking.publicCode), locale)}.pdf`;
}

export function renderResultPdf(
  result: ExamResult,
  patientName: string,
  printedAt: Date,
  locale: Locale,
): Promise<Buffer> {
  const { booking, current } = result;
  const t = translator(locale);
  const dateTime = clinicDateTime(locale);
  const { doc, width, pair, header, table, finish } = openPdf({
    Title: `${t(text.report)} ${booking.examType.name}`,
    Subject: booking.publicCode,
  });

  header(`${booking.unit.name} · ${booking.unit.address}`);
  doc.font('Helvetica-Bold').fontSize(14).fillColor(PDF_COLORS.ink).text(printable(booking.examType.name.toUpperCase()));
  doc.moveDown(0.4);
  pair(t(text.patient), patientName);
  pair(t(text.code), booking.publicCode);
  pair(t(text.performedAt), dateTime.format(new Date(booking.startsAt)));
  pair(t(text.issuedAt), dateTime.format(new Date(current.issuedAt)));
  if (current.status === 'amended') pair(t(text.version), t(amendedVersion(current.version)));
  doc.moveDown(0.8);

  if (current.items) {
    table(
      itemColumns(width, t),
      current.items.map((item) => [
        item.name,
        { text: formatValue(item, locale), color: flagColor(item.flag), bold: item.flag !== 'normal' },
        { text: item.referenceRange ?? '—', color: PDF_COLORS.mute },
        { text: t(text[item.flag]), color: flagColor(item.flag), bold: true },
      ]),
    );
  } else {
    doc.font('Helvetica-Bold').fontSize(10).fillColor(PDF_COLORS.ink).text(t(text.report));
    doc.moveDown(0.4);
    doc
      .font('Helvetica')
      .fontSize(10)
      .fillColor(PDF_COLORS.ink)
      .text(printable(current.report ?? ''), { width, lineGap: 3 });
  }

  doc.moveDown(1.5);
  doc
    .font('Helvetica')
    .fontSize(8)
    .fillColor(PDF_COLORS.mute)
    .text(t(resultPdfNote(dateTime.format(printedAt))), PDF_MARGIN, doc.y, { width });
  return finish();
}
