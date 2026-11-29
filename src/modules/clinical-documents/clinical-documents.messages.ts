import type { ClinicalDocumentKind } from '../../database/schema/clinical-documents.js';
import type { FieldConflict } from '../../lib/app-error.js';
import type { Message } from '../../lib/messages.js';

export const documentNotFound: Message = { pt: 'Documento não encontrado.', en: 'Document not found.' };

export const documentConflicts = {
  notIssuable: {
    code: 'INVALID_STATE',
    field: '_root',
    message: {
      pt: 'Só dá para emitir documentos de uma consulta confirmada que já começou ou de uma consulta concluída.',
      en: 'Documents can only be issued for a confirmed appointment that has started or for a completed appointment.',
    },
  },
  limit: {
    code: 'DOCUMENT_LIMIT',
    field: '_root',
    message: {
      pt: 'Esta consulta já tem o máximo de documentos emitidos.',
      en: 'This appointment already has the maximum number of issued documents.',
    },
  },
  revoked: {
    code: 'ALREADY_REVOKED',
    field: '_root',
    message: { pt: 'Este documento já foi revogado.', en: 'This document has already been revoked.' },
  },
} satisfies Record<string, FieldConflict>;

export const documentRules = {
  cidRequired: { pt: 'Informe o CID ou desmarque a inclusão do CID.', en: 'Enter the ICD code or turn off including it.' },
  cidNotAllowed: {
    pt: 'Só envie o CID quando o paciente autorizar a inclusão.',
    en: 'Only send the ICD code when the patient allows including it.',
  },
  cidFormat: {
    pt: 'Use um código CID-10, como J11 ou J11.1.',
    en: 'Use an ICD-10 code, such as J11 or J11.1.',
  },
  endAfterStart: { pt: 'O fim precisa ser depois do início.', en: 'The end must be after the start.' },
  sameDay: {
    pt: 'O comparecimento precisa ser no dia da consulta.',
    en: 'The attendance must be on the day of the appointment.',
  },
  startDateRange: {
    pt: 'O afastamento começa no dia da consulta ou em até 30 dias depois.',
    en: 'The leave starts on the appointment day or up to 30 days later.',
  },
  dateFormat: { pt: 'Use a data no formato AAAA-MM-DD.', en: 'Use the date in YYYY-MM-DD format.' },
  codeFormat: {
    pt: 'Use o código impresso no documento, como DOC-7F3K2Q.',
    en: 'Use the code printed on the document, such as DOC-7F3K2Q.',
  },
} satisfies Record<string, Message>;

export const documentKindNames: Record<ClinicalDocumentKind, Message> = {
  prescription: { pt: 'Receita', en: 'Prescription' },
  certificate: { pt: 'Atestado médico', en: 'Medical certificate' },
  attendance_declaration: { pt: 'Declaração de comparecimento', en: 'Attendance declaration' },
};

export const documentFileStems: Record<ClinicalDocumentKind, Message> = {
  prescription: { pt: 'receita', en: 'prescription' },
  certificate: { pt: 'atestado', en: 'certificate' },
  attendance_declaration: { pt: 'declaracao', en: 'declaration' },
};

export const documentPdfText = {
  doctor: { pt: 'Médico', en: 'Doctor' },
  patient: { pt: 'Paciente', en: 'Patient' },
  appointment: { pt: 'Consulta', en: 'Appointment' },
  issuedAt: { pt: 'Emitido em', en: 'Issued on' },
  medication: { pt: 'Medicamento', en: 'Medication' },
  dosage: { pt: 'Posologia', en: 'Dosage' },
  quantity: { pt: 'Quantidade', en: 'Quantity' },
  instructions: { pt: 'Orientações', en: 'Instructions' },
  cid: { pt: 'CID', en: 'ICD' },
  note: { pt: 'Observações', en: 'Notes' },
  verification: { pt: 'Verificação', en: 'Verification' },
  revoked: { pt: 'DOCUMENTO REVOGADO', en: 'REVOKED DOCUMENT' },
  revokeReason: { pt: 'Motivo da revogação', en: 'Reason for revocation' },
  signature: { pt: 'Assinatura e carimbo do médico', en: 'Doctor signature and stamp' },
} satisfies Record<string, Message>;

export const certificateText = (patientName: string, days: string, from: string, to: string): Message => ({
  pt: `Atesto, para os devidos fins, que ${patientName} esteve sob meus cuidados e precisa se afastar de suas atividades por ${days}, de ${from} a ${to}.`,
  en: `I certify that ${patientName} was under my care and needs to stay away from their activities for ${days}, from ${from} to ${to}.`,
});

export const certificateDays = (days: number): Message => ({
  pt: days === 1 ? '1 dia' : `${days} dias`,
  en: days === 1 ? '1 day' : `${days} days`,
});

export const declarationText = (patientName: string, day: string, from: string, to: string): Message => ({
  pt: `Declaro, para os devidos fins, que ${patientName} compareceu à consulta médica nesta unidade em ${day}, das ${from} às ${to}.`,
  en: `I declare that ${patientName} attended a medical appointment at this unit on ${day}, from ${from} to ${to}.`,
});

export const verificationNote = (code: string, url: string): Message => ({
  pt: `Confira a autenticidade com o código ${code} em ${url}`,
  en: `Check the authenticity with the code ${code} at ${url}`,
});

export const signatureNote: Message = {
  pt: 'Documento emitido eletronicamente pelo Saúde+. Não tem assinatura digital ICP-Brasil; a validade pode ser conferida pelo código de verificação.',
  en: 'Document issued electronically by Saúde+. It does not carry an ICP-Brasil digital signature; its validity can be checked with the verification code.',
};

export const documentPdfFooter = (code: string, page: number, pages: number): Message => ({
  pt: `${code} · sem assinatura digital ICP-Brasil · página ${page} de ${pages}`,
  en: `${code} · no ICP-Brasil digital signature · page ${page} of ${pages}`,
});
