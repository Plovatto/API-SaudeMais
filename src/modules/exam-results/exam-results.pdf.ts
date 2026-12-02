import { perLocale, type Locale } from '../../lib/locale.js';
import { translate, translator, type Message } from '../../lib/messages.js';
import { openPdf, PDF_COLORS, PDF_MARGIN, printable, type PdfColumn } from '../../lib/pdf.js';
import { clinicDateTime } from '../../lib/time.js';
import {
  amendedVersion,
  rangeSummary,
  resultFileStem,
  resultPageFooter,
  resultPdfNote,
  resultPdfText as text,
} from './exam-results.messages.js';
import type { DownloadedImage } from './exam-results.images.js';
import type { ExamResult, ResultItemView } from './exam-results.model.js';

const TONES = {
  normal: { ink: '#1c6b45', band: '#e8f5ee' },
  low: { ink: '#8a5600', band: '#fbf1de' },
  high: { ink: '#b3302f', band: '#fbeaea' },
};
const IMAGE_MAX_HEIGHT = 240;
const COLUMNS = { name: PDF_MARGIN + 10, value: 250, reference: 360, flag: 480 };

const toneOf = (flag: ResultItemView['flag']) => (flag === 'normal' || flag === 'low' ? TONES[flag] : TONES.high);

const numberFormat = perLocale((tag) => new Intl.NumberFormat(tag, { maximumFractionDigits: 3 }));

const formatValue = ({ value, unit }: ResultItemView, locale: Locale) =>
  `${typeof value === 'number' ? numberFormat(locale).format(value) : value}${unit ? ` ${unit}` : ''}`;

const itemColumns = (width: number, t: (message: Message) => string): PdfColumn[] => [
  { label: t(text.exam), x: COLUMNS.name, width: COLUMNS.value - COLUMNS.name - 8 },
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
  images: readonly DownloadedImage[] = [],
): Promise<Buffer> {
  const { booking, current } = result;
  const t = translator(locale);
  const dateTime = clinicDateTime(locale);
  const { doc, width, banner, facts, fill, keepSpace, table, finish } = openPdf({
    Title: `${t(text.report)} ${booking.examType.name}`,
    Subject: booking.publicCode,
  });

  banner(`${booking.unit.name} · ${booking.unit.address}`, t(text.report), booking.publicCode);
  doc.font('Helvetica-Bold').fontSize(16).fillColor(PDF_COLORS.ink).text(printable(booking.examType.name), { width });
  doc.moveDown(0.6);
  facts([
    [t(text.patient), patientName],
    [t(text.code), booking.publicCode],
    [t(text.performedAt), dateTime.format(new Date(booking.startsAt))],
    [t(text.issuedAt), dateTime.format(new Date(current.issuedAt))],
    ...(current.status === 'amended'
      ? [[t(text.version), t(amendedVersion(current.version))] satisfies [string, string]]
      : []),
  ]);
  doc.y += 18;

  if (current.items) {
    const items = current.items;
    const outOfRange = items.filter((item) => item.flag !== 'normal').length;
    const summary = outOfRange > 0 ? TONES.high : TONES.normal;
    const top = doc.y;
    fill(top, 28, summary.band, 6);
    doc
      .font('Helvetica-Bold')
      .fontSize(10)
      .fillColor(summary.ink)
      .text(t(rangeSummary(outOfRange, items.length)), COLUMNS.name, top + 9, { width: width - 20 });
    doc.x = PDF_MARGIN;
    doc.y = top + 42;
    table(
      itemColumns(width, t),
      items.map((item) => {
        const abnormal = item.flag !== 'normal';
        const { ink } = toneOf(item.flag);
        return [
          { text: item.name, bold: abnormal },
          { text: formatValue(item, locale), color: abnormal ? ink : PDF_COLORS.ink, bold: true },
          { text: item.referenceRange ?? '—', color: PDF_COLORS.mute },
          { text: t(text[item.flag]), color: ink, bold: abnormal },
        ];
      }),
      undefined,
      {
        headerFill: PDF_COLORS.band,
        rowFill: (index) => {
          const flag = items[index]?.flag;
          return flag && flag !== 'normal' ? toneOf(flag).band : undefined;
        },
      },
    );
  } else {
    doc.font('Helvetica-Bold').fontSize(11).fillColor(PDF_COLORS.brand).text(t(text.report));
    doc.moveDown(0.5);
    doc
      .font('Helvetica')
      .fontSize(10)
      .fillColor(PDF_COLORS.ink)
      .text(printable(current.report ?? ''), { width, lineGap: 4 });
  }

  if (images.length > 0) {
    doc.y += 18;
    keepSpace(IMAGE_MAX_HEIGHT + 40);
    doc.x = PDF_MARGIN;
    doc.font('Helvetica-Bold').fontSize(11).fillColor(PDF_COLORS.brand).text(t(text.images), { width });
    doc.moveDown(0.5);
    for (const { data, description } of images) {
      doc.font('Helvetica').fontSize(8);
      const captionHeight = doc.heightOfString(printable(description), { width }) + 6;
      keepSpace(IMAGE_MAX_HEIGHT + captionHeight + 12);
      doc.x = PDF_MARGIN;
      doc.image(data, { fit: [width, IMAGE_MAX_HEIGHT] });
      doc.y += 6;
      doc.fillColor(PDF_COLORS.mute).text(printable(description), PDF_MARGIN, doc.y, { width });
      doc.y += 12;
    }
  }

  const note = t(resultPdfNote(dateTime.format(printedAt)));
  const noteWidth = width - 24;
  doc.font('Helvetica').fontSize(8);
  const noteHeight = doc.heightOfString(note, { width: noteWidth }) + 20;
  doc.y += 18;
  keepSpace(noteHeight);
  const top = doc.y;
  fill(top, noteHeight, PDF_COLORS.band, 6);
  doc.fillColor(PDF_COLORS.mute).text(note, PDF_MARGIN + 12, top + 10, { width: noteWidth });
  return finish((page, pages) => t(resultPageFooter(booking.publicCode, page, pages)));
}
