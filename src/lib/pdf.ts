import PDFDocument from 'pdfkit';
import { BRAND, BRAND_COLOR, BRAND_LOGO } from './brand.js';

export const PDF_COLORS = {
  brand: BRAND_COLOR,
  ink: '#132322',
  mute: '#637372',
  line: '#e3e9e9',
  wash: '#eef4f4',
  stripe: '#f6f9f9',
};
export const PDF_MARGIN = 48;

const LOGO_SIZE = 30;
const CELL_GAP = 10;
const BAR_HEIGHT = 5;
const FIGURE_HEIGHT = 50;
const FIGURE_GAP = 8;

interface TableStyle {
  caps: boolean;
  header: number;
  body: number;
  headTop: number;
  headBottom: number;
  padding: number;
  headRule?: string;
  divider: boolean;
  fill?: string;
  stripe?: string;
}

const TABLE_STYLES = {
  regular: { caps: true, header: 7, body: 9, headTop: 0, headBottom: 4, padding: 6, headRule: PDF_COLORS.ink, divider: true },
  compact: {
    caps: false,
    header: 7.5,
    body: 8.5,
    headTop: 5,
    headBottom: 5,
    padding: 4,
    divider: false,
    fill: PDF_COLORS.wash,
    stripe: PDF_COLORS.stripe,
  },
} satisfies Record<string, TableStyle>;

const COMPACT = TABLE_STYLES.compact;
const KIND_WIDTH = 170;
const FACT_COLUMNS = 4;

export interface Letterhead {
  detail: string;
  kind: string;
  meta?: string | undefined;
}

function drawLogo(doc: PDFKit.PDFDocument, x: number, y: number, size: number, color: string) {
  const scale = size / BRAND_LOGO.width;
  doc.save().translate(x, y).scale(scale);
  for (const { path, opacity } of BRAND_LOGO.layers) doc.path(path).fillOpacity(opacity).fill(color);
  doc.restore();
}

const REPLACEMENTS: Record<string, string> = {
  '≤': '<=',
  '≥': '>=',
  '≠': '!=',
  '−': '-',
  'μ': 'µ',
  ...Object.fromEntries([...'⁰⁴⁵⁶⁷⁸⁹'].map((char, index) => [char, `^${'0456789'[index]}`])),
};

const WIN_ANSI_EXTRA = new Set([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x017d, 0x2018,
  0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x017e, 0x0178,
]);

const isWinAnsi = (char: string) => {
  const code = char.codePointAt(0) ?? 0;
  return [0x09, 0x0a, 0x0d].includes(code) || (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) || WIN_ANSI_EXTRA.has(code);
};

export const printable = (text: string) =>
  [...text.normalize('NFC')].map((char) => REPLACEMENTS[char] ?? (isWinAnsi(char) ? char : '?')).join('');

export interface PdfColumn {
  label: string;
  x: number;
  width: number;
  align?: 'left' | 'right';
}

export type PdfCell = string | { text: string; color?: string; bold?: boolean; bar?: number };

export interface PdfTableOptions {
  total?: PdfCell[] | undefined;
  compact?: boolean;
}

export interface PdfColumnSpec {
  label: string;
  sample: string;
  flexible?: boolean;
  align?: 'left' | 'right';
}

const longestWord = (doc: PDFKit.PDFDocument, text: string) =>
  Math.max(0, ...text.split(/\s+/).map((word) => doc.widthOfString(word)));

export function openPdf(info: PDFKit.DocumentInfo) {
  const doc = new PDFDocument({ size: 'A4', margin: PDF_MARGIN, bufferPages: true, info: { Author: BRAND, ...info } });
  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  const width = doc.page.width - PDF_MARGIN * 2;
  const bottom = () => doc.page.height - PDF_MARGIN;

  const rule = (color = PDF_COLORS.line) => {
    doc.moveTo(PDF_MARGIN, doc.y).lineTo(PDF_MARGIN + width, doc.y).lineWidth(0.6).strokeColor(color).stroke();
  };

  const pair = (label: string, value: string) => {
    doc.font('Helvetica').fontSize(8).fillColor(PDF_COLORS.mute).text(label, { continued: true });
    doc.font('Helvetica-Bold').fontSize(9).fillColor(PDF_COLORS.ink).text(`  ${printable(value)}`);
  };

  const keepSpace = (height: number) => {
    if (doc.y + height > bottom()) doc.addPage();
  };

  const letterhead = ({ detail, kind, meta }: Letterhead) => {
    const top = PDF_MARGIN - 8;
    const textX = PDF_MARGIN + LOGO_SIZE + 12;
    const textWidth = width - LOGO_SIZE - 12 - KIND_WIDTH - 16;
    drawLogo(doc, PDF_MARGIN, top + 2, LOGO_SIZE, PDF_COLORS.brand);
    doc.font('Helvetica-Bold').fontSize(15).fillColor(PDF_COLORS.ink).text(BRAND, textX, top, { lineBreak: false });
    doc.font('Helvetica').fontSize(8).fillColor(PDF_COLORS.mute).text(printable(detail), textX, top + 19, { width: textWidth });
    const detailBottom = doc.y;
    const right = PDF_MARGIN + width - KIND_WIDTH;
    doc
      .font('Helvetica-Bold')
      .fontSize(7.5)
      .fillColor(PDF_COLORS.brand)
      .text(printable(kind.toUpperCase()), right, top + 2, { width: KIND_WIDTH, align: 'right', characterSpacing: 1.2 });
    if (meta) {
      doc.font('Helvetica').fontSize(9).fillColor(PDF_COLORS.ink).text(printable(meta), right, top + 16, { width: KIND_WIDTH, align: 'right' });
    }
    doc.x = PDF_MARGIN;
    doc.y = Math.max(detailBottom, top + LOGO_SIZE) + 14;
    doc.moveTo(PDF_MARGIN, doc.y).lineTo(PDF_MARGIN + width, doc.y).lineWidth(1.2).strokeColor(PDF_COLORS.brand).stroke();
    doc.y += 28;
  };

  const facts = (items: [label: string, value: string][]) => {
    const gap = 16;
    const columns = Math.min(FACT_COLUMNS, Math.max(1, items.length));
    const columnWidth = (width - gap * (columns - 1)) / columns;
    for (let start = 0; start < items.length; start += columns) {
      const row = items.slice(start, start + columns);
      const top = doc.y;
      let bottom = top;
      row.forEach(([label, value], column) => {
        const x = PDF_MARGIN + column * (columnWidth + gap);
        doc
          .font('Helvetica-Bold')
          .fontSize(7)
          .fillColor(PDF_COLORS.mute)
          .text(printable(label.toUpperCase()), x, top, { width: columnWidth, characterSpacing: 0.8 });
        doc.font('Helvetica-Bold').fontSize(10).fillColor(PDF_COLORS.ink).text(printable(value), x, top + 12, { width: columnWidth });
        bottom = Math.max(bottom, doc.y);
      });
      doc.y = bottom + 12;
    }
    doc.x = PDF_MARGIN;
    rule();
  };

  const figures = (items: [label: string, value: string][]) => {
    const top = doc.y;
    const boxWidth = (width - FIGURE_GAP * (items.length - 1)) / Math.max(1, items.length);
    items.forEach(([label, value], index) => {
      const x = PDF_MARGIN + index * (boxWidth + FIGURE_GAP);
      const inner = { width: boxWidth - 20, lineBreak: false, ellipsis: true };
      doc.rect(x, top, boxWidth, FIGURE_HEIGHT).lineWidth(0.6).fillAndStroke(PDF_COLORS.wash, PDF_COLORS.line);
      doc.rect(x, top, boxWidth, 2).fill(PDF_COLORS.brand);
      doc.font('Helvetica').fontSize(7.5).fillColor(PDF_COLORS.mute).text(printable(label), x + 10, top + 11, inner);
      doc.font('Helvetica-Bold').fontSize(16).fillColor(PDF_COLORS.ink).text(printable(value), x + 10, top + 24, inner);
    });
    doc.x = PDF_MARGIN;
    doc.y = top + FIGURE_HEIGHT;
  };

  const fitColumns = (specs: PdfColumnSpec[]): PdfColumn[] => {
    const measure = (spec: PdfColumnSpec) => {
      doc.font('Helvetica-Bold').fontSize(COMPACT.header);
      const word = longestWord(doc, printable(spec.label));
      const label = doc.widthOfString(printable(spec.label));
      const sample = doc.font('Helvetica-Bold').fontSize(COMPACT.body).widthOfString(printable(spec.sample));
      const least = Math.max(word, spec.flexible ? Math.min(sample, word * 2) : sample) + CELL_GAP + 1;
      return { least, ideal: spec.flexible ? Math.max(least, label + CELL_GAP, sample + CELL_GAP) : least };
    };
    const sizes = specs.map(measure);
    const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
    const growable = specs.some((spec) => spec.flexible);
    const grows = (index: number) => !growable || Boolean(specs[index]?.flexible);
    const ideal = sum(sizes.map(({ ideal: size }) => size));
    const slack = sum(sizes.map(({ ideal: size, least }, index) => (grows(index) ? size - least : 0)));
    const room = width - ideal;
    const target = sizes.map(({ ideal: size, least }, index) => {
      if (room < 0) return slack > 0 && grows(index) ? Math.max(least, size + (room * (size - least)) / slack) : size;
      const share = sum(sizes.map(({ ideal: other }, position) => (grows(position) ? other : 0)));
      return grows(index) ? size + (room * size) / share : size;
    });
    const scale = Math.min(1, width / sum(target));
    let x = PDF_MARGIN;
    return specs.map(({ label, align }, index) => {
      const size = (target[index] ?? 0) * scale;
      const column: PdfColumn = { label, x: x + CELL_GAP / 2, width: size - CELL_GAP, align: align ?? (index === 0 ? 'left' : 'right') };
      x += size;
      return column;
    });
  };

  const table = (columns: PdfColumn[], rows: PdfCell[][], { total, compact = false }: PdfTableOptions = {}) => {
    const style: TableStyle = compact ? TABLE_STYLES.compact : TABLE_STYLES.regular;
    const left = Math.max(PDF_MARGIN, Math.min(...columns.map(({ x }) => x)) - CELL_GAP / 2);
    const right = Math.min(PDF_MARGIN + width, Math.max(...columns.map(({ x, width: size }) => x + size)) + CELL_GAP / 2);
    const band = (top: number, height: number, color: string) => doc.rect(left, top, right - left, height).fill(color);
    const hairline = (y: number, color: string, lineWidth = 0.6) =>
      doc.moveTo(left, y).lineTo(right, y).lineWidth(lineWidth).strokeColor(color).stroke();
    const labelOf = (label: string) => printable(style.caps ? label.toUpperCase() : label);
    const labelOptions = ({ width: size, align }: PdfColumn): PDFKit.Mixins.TextOptions =>
      style.caps ? { width: size, align, lineBreak: false, characterSpacing: 0.8 } : { width: size, align };
    const labelHeight = (column: PdfColumn) =>
      style.caps ? doc.currentLineHeight() : doc.heightOfString(labelOf(column.label), labelOptions(column));
    const tableHeader = () => {
      const top = doc.y;
      doc.font('Helvetica-Bold').fontSize(style.header);
      const inner = Math.max(0, ...columns.map(labelHeight));
      const height = style.headTop + inner + style.headBottom;
      if (style.fill) band(top, height, style.fill);
      doc.font('Helvetica-Bold').fontSize(style.header).fillColor(PDF_COLORS.mute);
      for (const column of columns) {
        const y = top + style.headTop + inner - labelHeight(column);
        doc.text(labelOf(column.label), column.x, y, labelOptions(column));
      }
      doc.y = top + height;
      if (style.headRule) hairline(doc.y, style.headRule);
    };
    const styleOf = (cell: PdfCell, strong: boolean) =>
      typeof cell === 'string' ? { text: cell, color: PDF_COLORS.ink, bold: strong } : { color: PDF_COLORS.ink, bold: strong, ...cell };
    const heightOf = (row: PdfCell[], strong: boolean) =>
      style.padding * 2 +
      Math.max(
        0,
        ...row.map((cell, index) => {
          const { text, bold } = styleOf(cell, strong);
          doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(style.body);
          return doc.heightOfString(printable(text), { width: (columns[index] ?? { width }).width });
        }),
      );
    const fits = (row: PdfCell[], strong: boolean) => doc.y + heightOf(row, strong) <= bottom();
    const bar = ({ x, width: size }: PdfColumn, middle: number, ratio: number) => {
      const y = middle - BAR_HEIGHT / 2;
      doc.rect(x, y, size, BAR_HEIGHT).fill(PDF_COLORS.line);
      doc.rect(x, y, size * Math.min(1, Math.max(0, ratio)), BAR_HEIGHT).fill(PDF_COLORS.brand);
    };
    const line = (row: PdfCell[], strong: boolean, shade?: string) => {
      const top = doc.y;
      const height = heightOf(row, strong);
      if (shade) band(top, height, shade);
      row.forEach((cell, index) => {
        const { text, color, bold, bar: ratio } = styleOf(cell, strong);
        const column = columns[index] ?? { label: '', x: PDF_MARGIN, width };
        if (ratio !== undefined) {
          bar(column, top + height / 2, ratio);
          return;
        }
        doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(style.body).fillColor(color);
        doc.text(printable(text), column.x, top + style.padding, { width: column.width, align: column.align });
      });
      doc.y = top + height;
    };
    const pageBreak = () => {
      doc.addPage();
      tableHeader();
    };
    tableHeader();
    rows.forEach((row, index) => {
      if (!fits(row, false)) pageBreak();
      else if (index > 0 && style.divider) hairline(doc.y, PDF_COLORS.line);
      line(row, false, index % 2 === 1 ? style.stripe : undefined);
    });
    if (total && rows.length > 0) {
      if (!fits(total, true)) pageBreak();
      hairline(doc.y, PDF_COLORS.ink, 0.8);
      line(total, true);
    } else if (style.fill) hairline(doc.y, PDF_COLORS.line);
    doc.x = PDF_MARGIN;
    doc.y += 4;
  };

  const finish = (footer?: (page: number, pages: number) => string) => {
    const { start, count } = doc.bufferedPageRange();
    for (let index = start; index < start + count; index++) {
      doc.switchToPage(index);
      doc.page.margins.bottom = 0;
      if (!footer) continue;
      const top = doc.page.height - PDF_MARGIN + 8;
      doc.moveTo(PDF_MARGIN, top).lineTo(PDF_MARGIN + width, top).lineWidth(0.6).strokeColor(PDF_COLORS.line).stroke();
      drawLogo(doc, PDF_MARGIN, top + 9, 11, PDF_COLORS.brand);
      doc
        .font('Helvetica')
        .fontSize(8)
        .fillColor(PDF_COLORS.mute)
        .text(printable(footer(index + 1, count)), PDF_MARGIN + 18, top + 10, {
          width: width - 18,
          align: 'right',
          lineBreak: false,
        });
    }
    doc.end();
    return done;
  };

  return { doc, width, pair, letterhead, facts, figures, fitColumns, keepSpace, table, finish };
}
