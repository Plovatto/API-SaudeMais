import '../../docs/zod-extend.js';
import { z } from 'zod';
import {
  CERTIFICATE_PATTERN,
  MAX_CERTIFICATE_LENGTH,
  SIGNATURE_PATTERN,
  signableDocumentKinds,
} from '../../database/schema/document-signatures.js';
import { registry } from '../../docs/registry.js';
import { localized } from '../../lib/messages.js';
import { instant } from '../appointments/appointments.model.js';
import { DEMO_CA_NAME, DIGEST_ALGORITHM, SIGNATURE_ALGORITHM } from './document-signing.crypto.js';

export const MAX_SIGNATURE_REQUESTS = 50;
export const signatureStatuses = ['unsigned', 'pending', 'signed', 'cancelled'] as const;
export const signatureChecks = ['unsigned', 'pending', 'cancelled', 'valid', 'invalid', 'unverifiable'] as const;
const signatureOutcomes = ['signed', 'unchanged'] as const;

const signerSchema = z.object({
  fullName: z.string().openapi({ example: 'Dra. Helena Duarte' }),
  council: z.string().openapi({ example: 'CRM' }),
  registryNumber: z.string().openapi({ example: '123456' }),
  registryUf: z.string().openapi({ example: 'SP' }),
});

const documentId = z.uuid(localized({ pt: 'Use o documentId da fila.', en: 'Use the documentId from the queue.' }));

export const signatureRequestsQuery = z.strictObject({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_SIGNATURE_REQUESTS)
    .default(MAX_SIGNATURE_REQUESTS)
    .openapi({ description: `Quantos pedidos devolver, de 1 a ${MAX_SIGNATURE_REQUESTS}.`, example: 20 }),
  after: documentId.optional().openapi({
    description: 'Continua a fila depois deste `documentId`, para pular pedidos que o provedor não conseguiu assinar.',
  }),
});

export const signatureRequestsSchema = registry.register(
  'SignatureRequests',
  z.array(
    z.object({
      documentId: z.uuid(),
      kind: z.enum(signableDocumentKinds).openapi({ example: 'prescription' }),
      digest: z.string().openapi({ description: 'SHA-256 do documento, em hexadecimal.', example: 'a3f1'.repeat(16) }),
      digestAlgorithm: z.literal(DIGEST_ALGORITHM),
      requestedAt: z.iso.datetime(),
      signer: signerSchema,
    }),
  ),
);

export const signatureInputSchema = registry.register(
  'DocumentSignatureRequest',
  z.strictObject({
    documentId,
    signature: z
      .string()
      .regex(
        new RegExp(SIGNATURE_PATTERN),
        localized({ pt: 'Envie a assinatura Ed25519 em base64.', en: 'Send the Ed25519 signature in base64.' }),
      )
      .openapi({
        description: `Assinatura ${SIGNATURE_ALGORITHM} (64 bytes, base64) da mensagem \`saude-mais/clinical-document-signature/v1\\n<digest>\`.`,
        example: `${'A'.repeat(85)}Q==`,
      }),
    certificate: z
      .string()
      .max(MAX_CERTIFICATE_LENGTH, localized({ pt: 'O certificado é longo demais.', en: 'The certificate is too long.' }))
      .regex(
        new RegExp(CERTIFICATE_PATTERN),
        localized({ pt: 'Envie o certificado emitido pela AC.', en: 'Send the certificate issued by the CA.' }),
      )
      .openapi({
        description: `Certificado da ${DEMO_CA_NAME}: dados em JSON e assinatura da AC, ambos em base64url, separados por ponto.`,
        example: `eyJ2IjoxfQ.${'A'.repeat(86)}`,
      }),
    signedAt: instant(
      { pt: 'Envie o horário da assinatura em ISO 8601.', en: 'Send the signing time in ISO 8601.' },
      'Momento da assinatura no provedor.',
    ),
  }),
);

export const signatureReceiptSchema = registry.register(
  'DocumentSignatureReceipt',
  z.object({
    documentId: z.uuid(),
    outcome: z.enum(signatureOutcomes).openapi({
      description: '`signed` quando a assinatura foi aceita agora e `unchanged` no reenvio da mesma assinatura.',
    }),
  }),
);

const certificateView = z.object({
  subject: z.string().openapi({
    example: 'CN=Dra. Helena Duarte:CRM 123456/SP, OU=Certificado de demonstração, O=ICP-Brasil (demonstração), C=BR',
  }),
  issuer: z.string().openapi({ example: DEMO_CA_NAME }),
  serial: z.string().openapi({ example: '9f2c4e1a7b3d5f6081a2c3d4e5f60718' }),
});

export const signatureSummarySchema = registry.register(
  'DocumentSignature',
  z.object({
    status: z.enum(signatureStatuses).openapi({
      description:
        '`unsigned` para declarações e documentos anteriores à assinatura digital, `pending` enquanto o provedor não assina, `signed` com a assinatura gravada e `cancelled` quando o documento foi revogado antes de assinar.',
      example: 'signed',
    }),
    signedAt: z.iso.datetime().nullable(),
    certificate: certificateView.nullable(),
  }),
);

export const signatureCheckSchema = registry.register(
  'DocumentSignatureCheck',
  z.object({
    status: z.enum(signatureChecks).openapi({
      description:
        '`valid` quando o certificado é da AC fixada, a assinatura confere e o documento não mudou; `invalid` se algo falhar; `unverifiable` quando a API não tem a chave da AC configurada.',
      example: 'valid',
    }),
    intact: z
      .boolean()
      .nullable()
      .openapi({ description: 'Se o conteúdo atual tem o mesmo resumo SHA-256 que foi assinado; nulo sem assinatura.' }),
    signedAt: z.iso.datetime().nullable(),
    certificate: certificateView.nullable(),
    environment: z.literal('demonstration').nullable().openapi({ description: 'Sempre ambiente de demonstração.' }),
  }),
);

export type SignatureRequests = z.infer<typeof signatureRequestsSchema>;
export type SignatureRequestsQuery = z.infer<typeof signatureRequestsQuery>;
export type SignatureInput = z.infer<typeof signatureInputSchema>;
export type SignatureReceipt = z.infer<typeof signatureReceiptSchema>;
export type SignatureSummary = z.infer<typeof signatureSummarySchema>;
export type SignatureCheckView = z.infer<typeof signatureCheckSchema>;
