import type { FieldConflict } from '../../lib/app-error.js';
import type { Message } from '../../lib/messages.js';
import { DEMO_CA_NAME } from './document-signing.crypto.js';

export const requestNotFound: Message = {
  pt: 'Nenhum pedido de assinatura tem este documentId.',
  en: 'No signature request has this documentId.',
};

export const signingNotConfigured: Message = {
  pt: 'A verificação de assinaturas não está configurada nesta API.',
  en: 'Signature verification is not configured on this API.',
};

export const signatureConflicts = {
  signed: {
    code: 'ALREADY_SIGNED',
    field: 'signature',
    message: {
      pt: 'Este documento já foi assinado com outra assinatura.',
      en: 'This document was already signed with a different signature.',
    },
  },
  cancelled: {
    code: 'DOCUMENT_REVOKED',
    field: 'documentId',
    message: {
      pt: 'O documento foi revogado e não pode mais ser assinado.',
      en: 'The document was revoked and can no longer be signed.',
    },
  },
  altered: {
    code: 'DOCUMENT_ALTERED',
    field: 'documentId',
    message: {
      pt: 'O conteúdo do documento não confere com o resumo pedido para assinatura.',
      en: 'The document content does not match the digest requested for signing.',
    },
  },
  document_signatures_certificate_serial_key: {
    code: 'CERTIFICATE_REUSED',
    field: 'certificate',
    message: {
      pt: 'Este certificado já foi usado em outra assinatura.',
      en: 'This certificate was already used for another signature.',
    },
  },
} satisfies Record<string, FieldConflict>;

export const signatureRules = {
  certificate: {
    code: 'INVALID_CERTIFICATE',
    field: 'certificate',
    message: {
      pt: `O certificado não foi emitido pela ${DEMO_CA_NAME} ou está malformado.`,
      en: `The certificate was not issued by ${DEMO_CA_NAME} or is malformed.`,
    },
  },
  signer: {
    code: 'SIGNER_MISMATCH',
    field: 'certificate',
    message: {
      pt: 'O titular do certificado não é o médico que emitiu o documento.',
      en: 'The certificate holder is not the doctor who issued the document.',
    },
  },
  signedAt: {
    code: 'SIGNED_AT_OUT_OF_RANGE',
    field: 'signedAt',
    message: {
      pt: 'O horário da assinatura está fora da validade do certificado, antes do pedido ou no futuro.',
      en: 'The signing time is outside the certificate validity, before the request or in the future.',
    },
  },
  signature: {
    code: 'INVALID_SIGNATURE',
    field: 'signature',
    message: {
      pt: 'A assinatura não confere com o resumo do documento e o certificado.',
      en: 'The signature does not match the document digest and the certificate.',
    },
  },
} satisfies Record<string, FieldConflict>;
