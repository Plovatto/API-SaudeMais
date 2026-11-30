import { sql } from 'drizzle-orm';
import { check, foreignKey, index, jsonb, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';
import { clinicalDocuments } from './clinical-documents.js';
import { timestamptz } from './columns.js';
import { integrationClients } from './integration-clients.js';

export const signableDocumentKinds = ['prescription', 'certificate'] as const;

export const SIGNATURE_PATTERN = '^[A-Za-z0-9+/]{85}[AQgw]==$';
export const CERTIFICATE_PATTERN = '^[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]{86}$';
export const MAX_CERTIFICATE_LENGTH = 4000;
export const CERTIFICATE_SERIAL_PATTERN = '^[0-9a-f]{32}$';
export const DIGEST_PATTERN = '^[0-9a-f]{64}$';
export const MAX_CERTIFICATE_SUBJECT = 300;
export const MAX_CERTIFICATE_ISSUER = 120;

export interface SignerSnapshot {
  fullName: string;
  council: string;
  registryNumber: string;
  registryUf: string;
}

const signedColumns = [
  'client_id',
  'signature',
  'certificate',
  'certificate_serial',
  'certificate_subject',
  'certificate_issuer',
  'signed_at',
  'received_at',
];

export const documentSignatures = pgTable(
  'document_signatures',
  {
    documentId: uuid('document_id').primaryKey(),
    digest: text('digest').notNull(),
    signer: jsonb('signer').$type<SignerSnapshot>().notNull(),
    requestedAt: timestamptz('requested_at').notNull(),
    cancelledAt: timestamptz('cancelled_at'),
    clientId: uuid('client_id'),
    signature: text('signature'),
    certificate: text('certificate'),
    certificateSerial: text('certificate_serial'),
    certificateSubject: text('certificate_subject'),
    certificateIssuer: text('certificate_issuer'),
    signedAt: timestamptz('signed_at'),
    receivedAt: timestamptz('received_at'),
  },
  (table) => [
    foreignKey({
      name: 'document_signatures_document_id_fkey',
      columns: [table.documentId],
      foreignColumns: [clinicalDocuments.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'document_signatures_client_id_fkey',
      columns: [table.clientId],
      foreignColumns: [integrationClients.id],
    }).onDelete('restrict'),
    unique('document_signatures_certificate_serial_key').on(table.certificateSerial),
    index('document_signatures_pending_idx')
      .on(table.requestedAt, table.documentId)
      .where(sql`signature is null and cancelled_at is null`),
    check('document_signatures_digest_check', sql.raw(`digest ~ '${DIGEST_PATTERN}'`)),
    check(
      'document_signatures_signer_check',
      sql`jsonb_typeof(signer) = 'object' and octet_length(signer::text) <= 512 and jsonb_typeof(signer->'fullName') = 'string' and jsonb_typeof(signer->'council') = 'string' and jsonb_typeof(signer->'registryNumber') = 'string' and jsonb_typeof(signer->'registryUf') = 'string'`,
    ),
    check('document_signatures_state_check', sql.raw(`num_nulls(${signedColumns.join(', ')}) in (0, ${signedColumns.length})`)),
    check('document_signatures_cancelled_check', sql`cancelled_at is null or (signature is null and cancelled_at >= requested_at)`),
    check('document_signatures_signature_check', sql.raw(`signature ~ '${SIGNATURE_PATTERN}'`)),
    check(
      'document_signatures_certificate_check',
      sql.raw(`char_length(certificate) <= ${MAX_CERTIFICATE_LENGTH} and certificate ~ '${CERTIFICATE_PATTERN}'`),
    ),
    check('document_signatures_certificate_serial_check', sql.raw(`certificate_serial ~ '${CERTIFICATE_SERIAL_PATTERN}'`)),
    check(
      'document_signatures_certificate_subject_check',
      sql.raw(`char_length(certificate_subject) between 1 and ${MAX_CERTIFICATE_SUBJECT}`),
    ),
    check(
      'document_signatures_certificate_issuer_check',
      sql.raw(`char_length(certificate_issuer) between 1 and ${MAX_CERTIFICATE_ISSUER}`),
    ),
    check('document_signatures_received_check', sql`received_at >= requested_at`),
  ],
);
