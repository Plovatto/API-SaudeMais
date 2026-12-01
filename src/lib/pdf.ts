import PDFDocument from 'pdfkit';
import { BRAND, BRAND_COLOR } from './brand.js';

export const PDF_COLORS = { brand: BRAND_COLOR, ink: '#132322', mute: '#637372', line: '#e3e9e9', band: '#edf4f4' };
export const PDF_MARGIN = 48;

const ROW_ROOM = 40;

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

type PdfCell = string | { text: string; color?: string; bold?: boolean };

export interface PdfTableStyle {
  headerFill?: string;
  rowFill?: (index: number) => string | undefined;
}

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

  const header = (subtitle: string) => {
    doc.font('Helvetica-Bold').fontSize(16).fillColor(PDF_COLORS.brand).text(BRAND);
    doc.font('Helvetica').fontSize(9).fillColor(PDF_COLORS.mute).text(printable(subtitle));
    doc.moveDown(0.6);
    rule(PDF_COLORS.brand);
    doc.moveDown(0.8);
  };

  const keepSpace = (height: number) => {
    if (doc.y + height > bottom()) doc.addPage();
  };

  const fill = (top: number, height: number, color: string, radius = 0) => {
    doc.roundedRect(PDF_MARGIN, top, width, height, radius).fill(color);
  };

  const banner = (subtitle: string, kind: string, reference: string) => {
    const side = 150;
    doc.font('Helvetica').fontSize(9);
    const subtitleWidth = width - side - 12;
    const height = 74 + doc.heightOfString(printable(subtitle), { width: subtitleWidth });
    doc.rect(0, 0, doc.page.width, height).fill(PDF_COLORS.brand);
    doc.font('Helvetica-Bold').fontSize(20).fillColor('#ffffff').text(BRAND, PDF_MARGIN, 30);
    doc.font('Helvetica').fontSize(9).text(printable(subtitle), PDF_MARGIN, 56, { width: subtitleWidth });
    const right = PDF_MARGIN + width - side;
    doc.font('Helvetica').fontSize(9).text(printable(kind), right, 35, { width: side, align: 'right' });
    doc.font('Helvetica-Bold').fontSize(13).text(printable(reference), right, 50, { width: side, align: 'right' });
    doc.x = PDF_MARGIN;
    doc.y = height + 24;
  };

  const facts = (items: [label: string, value: string][]) => {
    const inset = 14;
    const columnWidth = (width - inset * 3) / 2;
    const rows = Array.from({ length: Math.ceil(items.length / 2) }, (_, index) => items.slice(index * 2, index * 2 + 2));
    const heights = rows.map((row) => {
      doc.font('Helvetica-Bold').fontSize(10);
      return 12 + Math.max(...row.map(([, value]) => doc.heightOfString(printable(value), { width: columnWidth })));
    });
    const height = heights.reduce((sum, rowHeight) => sum + rowHeight + 10, inset * 2 - 10);
    const top = doc.y;
    fill(top, height, PDF_COLORS.band, 8);
    let y = top + inset;
    rows.forEach((row, index) => {
      row.forEach(([label, value], column) => {
        const x = PDF_MARGIN + inset + column * (columnWidth + inset);
        doc.font('Helvetica').fontSize(8).fillColor(PDF_COLORS.mute).text(printable(label), x, y, { width: columnWidth });
        doc.font('Helvetica-Bold').fontSize(10).fillColor(PDF_COLORS.ink).text(printable(value), x, y + 12, { width: columnWidth });
      });
      y += (heights[index] ?? 0) + 10;
    });
    doc.x = PDF_MARGIN;
    doc.y = top + height;
  };

  const table = (columns: PdfColumn[], rows: PdfCell[][], total?: PdfCell[], style: PdfTableStyle = {}) => {
    const tableHeader = () => {
      if (style.headerFill) {
        fill(doc.y, 22, style.headerFill, 4);
        doc.y += 7;
      }
      const top = doc.y;
      doc.font('Helvetica-Bold').fontSize(8).fillColor(PDF_COLORS.mute);
      for (const { label, x, width: columnWidth, align } of columns) {
        doc.text(printable(label), x, top, { width: columnWidth, align, lineBreak: false });
      }
      if (style.headerFill) {
        doc.y = top + 22;
        return;
      }
      doc.y = top + 13;
      rule(PDF_COLORS.ink);
      doc.y += 6;
    };
    const styleOf = (cell: PdfCell, strong: boolean) =>
      typeof cell === 'string' ? { text: cell, color: PDF_COLORS.ink, bold: strong } : { color: PDF_COLORS.ink, bold: strong, ...cell };
    const heightOf = (row: PdfCell[], strong: boolean) =>
      Math.max(
        0,
        ...row.map((cell, index) => {
          const { text, bold } = styleOf(cell, strong);
          doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9);
          return doc.heightOfString(printable(text), { width: (columns[index] ?? { width }).width });
        }),
      );
    const fits = (row: PdfCell[], strong: boolean) => doc.y + Math.max(ROW_ROOM, heightOf(row, strong) + 10) <= bottom();
    const line = (row: PdfCell[], strong: boolean) => {
      const top = doc.y;
      let end = top;
      row.forEach((cell, index) => {
        const { text, color, bold } = styleOf(cell, strong);
        const { x, width: columnWidth, align } = columns[index] ?? { x: PDF_MARGIN, width };
        doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).fillColor(color);
        doc.text(printable(text), x, top, { width: columnWidth, align });
        end = Math.max(end, doc.y);
      });
      doc.y = end + 5;
    };
    const pageBreak = () => {
      doc.addPage();
      tableHeader();
    };
    tableHeader();
    rows.forEach((row, index) => {
      if (!fits(row, false)) pageBreak();
      const background = style.rowFill?.(index);
      if (background) fill(doc.y - 4, heightOf(row, false) + 8, background);
      line(row, false);
      if (index < rows.length - 1) {
        rule();
        doc.y += 5;
      }
    });
    if (total && rows.length > 0) {
      if (!fits(total, true)) pageBreak();
      else {
        rule(PDF_COLORS.ink);
        doc.y += 5;
      }
      line(total, true);
    }
    doc.y += 4;
  };

  const finish = (footer?: (page: number, pages: number) => string) => {
    if (footer) {
      const { start, count } = doc.bufferedPageRange();
      for (let index = start; index < start + count; index++) {
        doc.switchToPage(index);
        doc.page.margins.bottom = 0;
        doc
          .font('Helvetica')
          .fontSize(8)
          .fillColor(PDF_COLORS.mute)
          .text(printable(footer(index + 1, count)), PDF_MARGIN, doc.page.height - PDF_MARGIN + 16, {
            width,
            align: 'center',
            lineBreak: false,
          });
      }
    }
    doc.end();
    return done;
  };

  return { doc, width, pair, header, banner, facts, fill, keepSpace, table, finish };
}
