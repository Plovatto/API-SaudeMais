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
  normal: { ink: '#1c6b45' },
  low: { ink: '#8a5600' },
  high: { ink: '#b3302f' },
};
const IMAGE_MAX_HEIGHT = 240;
const COLUMNS = { name: PDF_MARGIN, value: 250, reference: 360, flag: 480 };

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
  const { doc, width, letterhead, facts, keepSpace, table, finish } = openPdf({
    Title: `${t(text.report)} ${booking.examType.name}`,
    Subject: booking.examType.name,
  });

  letterhead({
    detail: `${booking.unit.name} · ${booking.unit.address}`,
    kind: t(text.report),
    meta: dateTime.format(new Date(current.issuedAt)),
  });
  doc.font('Helvetica-Bold').fontSize(18).fillColor(PDF_COLORS.ink).text(printable(booking.examType.name), { width });
  doc.moveDown(0.8);
  facts([
    [t(text.patient), patientName],
    [t(text.performedAt), dateTime.format(new Date(booking.startsAt))],
    [t(text.issuedAt), dateTime.format(new Date(current.issuedAt))],
    ...(current.status === 'amended'
      ? [[t(text.version), t(amendedVersion(current.version))] satisfies [string, string]]
      : []),
  ]);
  doc.y += 20;

  if (current.items) {
    const items = current.items;
    const outOfRange = items.filter((item) => item.flag !== 'normal').length;
    const summary = outOfRange > 0 ? TONES.high : TONES.normal;
    const top = doc.y;
    doc.circle(PDF_MARGIN + 3.5, top + 5.5, 3.5).fill(summary.ink);
    doc
      .font('Helvetica-Bold')
      .fontSize(10)
      .fillColor(summary.ink)
      .text(t(rangeSummary(outOfRange, items.length)), PDF_MARGIN + 14, top, { width: width - 14 });
    doc.x = PDF_MARGIN;
    doc.y = top + 30;
    table(
      itemColumns(width, t),
      items.map((item) => {
        const abnormal = item.flag !== 'normal';
        const { ink } = toneOf(item.flag);
        return [
          { text: item.name, bold: abnormal },
          { text: formatValue(item, locale), color: abnormal ? ink : PDF_COLORS.ink, bold: true },
          { text: item.referenceRange ?? '—', color: PDF_COLORS.mute },
          { text: t(text[item.flag]), color: ink, bold: true },
        ];
      }),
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
  doc.font('Helvetica').fontSize(8);
  const noteHeight = doc.heightOfString(note, { width }) + 14;
  doc.y += 22;
  keepSpace(noteHeight);
  doc.x = PDF_MARGIN;
  doc.fillColor(PDF_COLORS.mute).text(note, PDF_MARGIN, doc.y, { width });
  return finish((page, pages) => t(resultPageFooter(booking.examType.name, page, pages)));
}
