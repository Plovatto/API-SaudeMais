import { formatCpf } from '../../lib/cpf.js';
import { perLocale, type Locale } from '../../lib/locale.js';
import { translate, translator } from '../../lib/messages.js';
import { openPdf, PDF_COLORS, PDF_MARGIN, printable } from '../../lib/pdf.js';
import { civilDate, civilDateIn, clinicDateTime, CLINIC_TIME_ZONE, DAY, formatCivilDay, HOUR_STYLE } from '../../lib/time.js';
import {
  certificateDays,
  certificateText,
  declarationText,
  documentFileStems,
  documentKindNames,
  documentPdfFooter,
  documentPdfText as text,
  patientAgeText,
  patientSexNames,
  prescriptionCopies,
  prescriptionTitles,
  signatureNote,
  signedNote,
  validityText,
  verificationNote,
} from './clinical-documents.messages.js';
import type { SignatureCheckView } from '../document-signing/document-signing.model.js';
import { PRESCRIPTION_COPIES, PRESCRIPTION_VALIDITY_DAYS, type ClinicalDocument } from './clinical-documents.model.js';
import type { PrintableDocument } from './clinical-documents.repository.js';

const VERIFY_PATHS: Record<Locale, string> = { pt: '/verificar', en: '/en/verify' };

const REVOKED_COLOR = '#b3302f';
const SEAL_COLOR = '#1f6f5c';

type Pair = [label: string, value: string];

export interface DocumentLayout {
  title: string;
  header: Pair[];
  paragraphs: string[];
  blocks: { heading: string; pairs: Pair[] }[];
  details: Pair[];
  revoked: Pair | null;
  signature: [name: string, label: string];
  seal: { title: string; pairs: Pair[] } | null;
  copies: (string | null)[];
  verification: string;
  note: string;
  footer: (page: number, pages: number) => string;
}

const clinicTime = perLocale(
  (tag, locale) =>
    new Intl.DateTimeFormat(tag, { timeZone: CLINIC_TIME_ZONE, hour: HOUR_STYLE[locale], minute: '2-digit' }),
);

const registryOf = ({ council, registryNumber, registryUf }: ClinicalDocument['doctor']) =>
  `${council} ${registryNumber}/${registryUf}`;

export const verificationUrl = (appUrl: string, code: string, locale: Locale) =>
  `${appUrl}${VERIFY_PATHS[locale]}?codigo=${code}`;

export function documentFileName({ kind, verificationCode }: ClinicalDocument, locale: Locale): string {
  return `${translate(documentFileStems[kind], locale)}-${verificationCode}.pdf`;
}

const pairs = (entries: [string, string | null][]): Pair[] =>
  entries.filter((entry): entry is Pair => entry[1] !== null);

function contentOf(document: ClinicalDocument, patientName: string, locale: Locale) {
  const t = translator(locale);
  switch (document.kind) {
    case 'prescription': {
      const { type, patientAge, patientSex, patientAddress } = document.content;
      const days = PRESCRIPTION_VALIDITY_DAYS[type];
      return {
        paragraphs: [],
        blocks: document.content.items.map(({ medication, dosage, quantity, days: itemDays, instructions }, index) => ({
          heading: `${index + 1}. ${medication}`,
          pairs: pairs([
            [t(text.dosage), dosage],
            [t(text.quantity), quantity],
            [t(text.duration), itemDays === undefined ? null : t(certificateDays(itemDays))],
            [t(text.instructions), instructions],
          ]),
        })),
        details: pairs([
          [t(text.patientAge), patientAge === undefined ? null : t(patientAgeText(patientAge))],
          [t(text.patientSex), patientSex ? t(patientSexNames[patientSex]) : null],
          [t(text.patientAddress), patientAddress ?? null],
          [t(text.validity), document.validUntil && days ? t(validityText(formatCivilDay(document.validUntil, locale), days)) : null],
        ]),
      };
    }
    case 'certificate': {
      const { startDate, days, includeCid, cid, note } = document.content;
      const endDate = civilDate(Date.parse(startDate) + (days - 1) * DAY);
      return {
        paragraphs: [
          t(
            certificateText(
              patientName,
              t(certificateDays(days)),
              formatCivilDay(startDate, locale),
              formatCivilDay(endDate, locale),
            ),
          ),
        ],
        blocks: [],
        details: pairs([
          [t(text.cid), includeCid ? cid : null],
          [t(text.note), note],
        ]),
      };
    }
    case 'attendance_declaration': {
      const { startsAt, endsAt, note } = document.content;
      const day = formatCivilDay(civilDateIn(CLINIC_TIME_ZONE, new Date(startsAt)), locale);
      const time = clinicTime(locale);
      return {
        paragraphs: [
          t(declarationText(patientName, day, time.format(new Date(startsAt)), time.format(new Date(endsAt)))),
        ],
        blocks: [],
        details: pairs([[t(text.note), note]]),
      };
    }
  }
}

function sealOf(signature: SignatureCheckView, locale: Locale): DocumentLayout['seal'] {
  const { status, certificate, signedAt } = signature;
  if (status !== 'valid' || !certificate || !signedAt) return null;
  const t = translator(locale);
  return {
    title: t(text.sealTitle),
    pairs: [
      [t(text.sealSubject), certificate.subject],
      [t(text.sealIssuer), certificate.issuer],
      [t(text.sealTime), clinicDateTime(locale).format(new Date(signedAt))],
    ],
  };
}

const copiesOf = (document: ClinicalDocument, locale: Locale) =>
  document.kind === 'prescription' && PRESCRIPTION_COPIES[document.content.type] > 1
    ? prescriptionCopies.slice(0, PRESCRIPTION_COPIES[document.content.type]).map((copy) => translate(copy, locale))
    : [null];

export function documentLayout(
  {
    document,
    patientName,
    patientCpf,
    specialty,
    rqe,
  }: Pick<PrintableDocument, 'document' | 'patientName' | 'patientCpf' | 'specialty' | 'rqe'>,
  signature: SignatureCheckView,
  locale: Locale,
  appUrl: string,
): DocumentLayout {
  const t = translator(locale);
  const dateTime = clinicDateTime(locale);
  const { doctor, verificationCode, revokedAt, revokeReason } = document;
  const seal = sealOf(signature, locale);
  return {
    title: t(document.kind === 'prescription' ? prescriptionTitles[document.content.type] : documentKindNames[document.kind]),
    header: pairs([
      [t(text.doctor), [doctor.fullName, registryOf(doctor), specialty, rqe && `RQE ${rqe}`].filter(Boolean).join(' · ')],
      [t(text.patient), patientName],
      [t(text.cpf), patientCpf && formatCpf(patientCpf)],
      [t(text.appointment), dateTime.format(new Date(document.appointmentStartsAt))],
      [t(text.issuedAt), dateTime.format(new Date(document.issuedAt))],
    ]),
    ...contentOf(document, patientName, locale),
    revoked:
      revokedAt && revokeReason
        ? [`${t(text.revoked)} · ${dateTime.format(new Date(revokedAt))}`, `${t(text.revokeReason)}: ${revokeReason}`]
        : null,
    signature: [`${doctor.fullName} · ${registryOf(doctor)}`, t(seal ? text.sealSigner : text.signature)],
    seal,
    copies: copiesOf(document, locale),
    verification: t(verificationNote(verificationCode, verificationUrl(appUrl, verificationCode, locale))),
    note: t(seal ? signedNote : signatureNote),
    footer: (page, pages) => t(documentPdfFooter(verificationCode, page, pages, seal !== null)),
  };
}

export function renderDocumentPdf(
  printableDocument: PrintableDocument,
  signature: SignatureCheckView,
  locale: Locale,
  appUrl: string,
): Promise<Buffer> {
  const layout = documentLayout(printableDocument, signature, locale, appUrl);
  const { unit, document } = printableDocument;
  const { doc, width, pair, header, keepSpace, finish } = openPdf({
    Title: layout.title,
    Subject: document.verificationCode,
  });
  const paragraph = (value: string, size = 11) =>
    doc.font('Helvetica').fontSize(size).fillColor(PDF_COLORS.ink).text(printable(value), PDF_MARGIN, doc.y, {
      width,
      lineGap: 3,
    });

  const renderCopy = (copy: string | null) => {
    header(`${unit.name} · ${unit.address}`);
    if (copy) {
      doc.font('Helvetica-Bold').fontSize(8).fillColor(PDF_COLORS.mute).text(printable(copy.toUpperCase()), { width, align: 'right' });
      doc.moveDown(0.4);
    }
    doc.font('Helvetica-Bold').fontSize(16).fillColor(PDF_COLORS.ink).text(printable(layout.title.toUpperCase()));
    doc.moveDown(0.4);
    for (const [label, value] of layout.header) pair(label, value);
    if (layout.revoked) {
      doc.moveDown(0.6);
      const [title, reason] = layout.revoked;
      doc.font('Helvetica-Bold').fontSize(11).fillColor(REVOKED_COLOR).text(printable(title));
      doc.font('Helvetica').fontSize(9).fillColor(REVOKED_COLOR).text(printable(reason), { width });
    }
    doc.moveDown(1);
    for (const value of layout.paragraphs) {
      paragraph(value);
      doc.moveDown(0.6);
    }
    for (const { heading, pairs } of layout.blocks) {
      keepSpace(60);
      doc.font('Helvetica-Bold').fontSize(11).fillColor(PDF_COLORS.ink).text(printable(heading), PDF_MARGIN, doc.y, { width });
      for (const [label, value] of pairs) pair(label, value);
      doc.moveDown(0.6);
    }
    for (const [label, value] of layout.details) pair(label, value);

    keepSpace(120);
    doc.moveDown(3);
    const lineWidth = 220;
    const lineX = PDF_MARGIN + (width - lineWidth) / 2;
    doc.moveTo(lineX, doc.y).lineTo(lineX + lineWidth, doc.y).lineWidth(0.6).strokeColor(PDF_COLORS.mute).stroke();
    doc.moveDown(0.3);
    const [name, label] = layout.signature;
    doc.font('Helvetica-Bold').fontSize(9).fillColor(PDF_COLORS.ink).text(printable(name), PDF_MARGIN, doc.y, {
      width,
      align: 'center',
    });
    doc.font('Helvetica').fontSize(8).fillColor(PDF_COLORS.mute).text(printable(label), { width, align: 'center' });
    if (layout.seal) {
      doc.moveDown(1);
      keepSpace(80);
      doc.font('Helvetica-Bold').fontSize(9).fillColor(SEAL_COLOR).text(printable(layout.seal.title), PDF_MARGIN, doc.y, { width });
      doc.moveDown(0.2);
      for (const [sealLabel, value] of layout.seal.pairs) pair(sealLabel, value);
    }
    doc.moveDown(2);
    doc.font('Helvetica-Bold').fontSize(9).fillColor(PDF_COLORS.ink).text(printable(layout.verification), PDF_MARGIN, doc.y, {
      width,
    });
    doc.moveDown(0.4);
    doc.font('Helvetica').fontSize(8).fillColor(PDF_COLORS.mute).text(printable(layout.note), { width });
  };

  layout.copies.forEach((copy, index) => {
    if (index > 0) doc.addPage();
    renderCopy(copy);
  });
  return finish(layout.footer);
}
