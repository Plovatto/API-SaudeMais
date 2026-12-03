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
    .openapi({ description: `How many requests to return, from 1 to ${MAX_SIGNATURE_REQUESTS}.`, example: 20 }),
  after: documentId.optional().openapi({
    description: 'Continues the queue after this `documentId`, to skip requests the provider could not sign.',
  }),
});

export const signatureRequestsSchema = registry.register(
  'SignatureRequests',
  z.array(
    z.object({
      documentId: z.uuid(),
      kind: z.enum(signableDocumentKinds).openapi({ example: 'prescription' }),
      digest: z.string().openapi({ description: 'SHA-256 digest of the document, in hexadecimal.', example: 'a3f1'.repeat(16) }),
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
        description: `${SIGNATURE_ALGORITHM} signature (64 bytes, base64) of the message\`saude-mais/clinical-document-signature/v1\\n<digest>\`.`,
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
        description: `Certificate from ${DEMO_CA_NAME}: JSON data and the CA signature, both base64url-encoded and separated by a dot.`,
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
      description: '`signed` when the signature was accepted now and `unchanged` when the same signature is resubmitted.',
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
        '`unsigned` for declarations and documents issued before digital signing, `pending` while the provider has not signed, `signed` once the signature is stored and `cancelled` when the document was revoked before being signed.',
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
        '`valid` when the certificate comes from the pinned CA, the signature matches and the document has not changed; `invalid` if anything fails; `unverifiable` when the API has no CA key configured.',
      example: 'valid',
    }),
    intact: z
      .boolean()
      .nullable()
      .openapi({ description: 'Whether the current content has the same SHA-256 digest that was signed; null when unsigned.' }),
    signedAt: z.iso.datetime().nullable(),
    certificate: certificateView.nullable(),
    environment: z.literal('demonstration').nullable().openapi({ description: 'Always the demonstration environment.' }),
  }),
);

export type SignatureRequests = z.infer<typeof signatureRequestsSchema>;
export type SignatureRequestsQuery = z.infer<typeof signatureRequestsQuery>;
export type SignatureInput = z.infer<typeof signatureInputSchema>;
export type SignatureReceipt = z.infer<typeof signatureReceiptSchema>;
export type SignatureSummary = z.infer<typeof signatureSummarySchema>;
export type SignatureCheckView = z.infer<typeof signatureCheckSchema>;
