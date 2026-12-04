import { sql } from 'drizzle-orm';
import { check, foreignKey, index, jsonb, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';
import { LONG_CODE_LENGTH, publicCodePattern, SHORT_CODE_LENGTH } from '../../lib/public-code.js';
import { bookingKinds, bookings } from './bookings.js';
import { isOneOf, quotedList, timestamptz, uuidv7Id } from './columns.js';
import { doctorProfiles } from './doctor-profiles.js';
import { locales } from './locales.js';
import { users } from './users.js';

export const clinicalDocumentKinds = ['prescription', 'certificate', 'attendance_declaration'] as const;
export type ClinicalDocumentKind = (typeof clinicalDocumentKinds)[number];

export const DOCUMENT_CODE_PREFIX = 'DOC';
export const DOCUMENT_CODE_PATTERN = publicCodePattern(DOCUMENT_CODE_PREFIX, [SHORT_CODE_LENGTH, LONG_CODE_LENGTH]);
export const MAX_DOCUMENT_REVOKE_REASON = 300;
export const MAX_DOCUMENT_PAYLOAD_BYTES = 16384;
export const PRESCRIPTION_ITEMS = { min: 1, max: 20 } as const;
export const CERTIFICATE_DAYS = { min: 1, max: 90 } as const;
export const PRESCRIPTION_ITEM_DAYS = { min: 1, max: 365 } as const;

export interface PrescriptionItem {
  medication: string;
  dosage: string;
  instructions: string | null;
  quantity: string | null;
  days?: number;
}

export const prescriptionTypes = ['simple', 'antimicrobial', 'special_control'] as const;
export type PrescriptionType = (typeof prescriptionTypes)[number];
export const patientSexes = ['female', 'male'] as const;
export type PatientSex = (typeof patientSexes)[number];
export const PATIENT_AGE = { min: 0, max: 130 } as const;
export const PATIENT_ADDRESS = { min: 5, max: 200 } as const;

interface PrescriptionBase {
  items: PrescriptionItem[];
}

export type PrescriptionPayload = PrescriptionBase &
  (
    | { type: 'simple' }
    | { type: 'antimicrobial'; patientAge: number; patientSex: PatientSex }
    | { type: 'special_control'; patientAddress: string }
  );

export interface CertificatePayload {
  startDate: string;
  days: number;
  includeCid: boolean;
  cid: string | null;
  note: string | null;
}

export interface DeclarationPayload {
  startsAt: string;
  endsAt: string;
  note: string | null;
}

export type ClinicalDocumentPayload = PrescriptionPayload | CertificatePayload | DeclarationPayload;

const lacks = (...keys: string[]) => `not payload ?| array[${quotedList(keys)}]`;

const prescriptionTypeShape = [
  `case payload->>'type'`,
  `when 'simple' then ${lacks('patientAge', 'patientSex', 'patientAddress')}`,
  `when 'antimicrobial' then case when jsonb_typeof(payload->'patientAge') = 'number' then (payload->>'patientAge')::numeric between ${PATIENT_AGE.min} and ${PATIENT_AGE.max} and (payload->>'patientAge')::numeric % 1 = 0 else false end and coalesce(payload->>'patientSex' in (${quotedList(patientSexes)}), false) and ${lacks('patientAddress')}`,
  `when 'special_control' then case when jsonb_typeof(payload->'patientAddress') = 'string' then char_length(payload->>'patientAddress') between ${PATIENT_ADDRESS.min} and ${PATIENT_ADDRESS.max} else false end and ${lacks('patientAge', 'patientSex')}`,
  `else false end`,
].join(' ');

const payloadShape = [
  `(kind = 'prescription' and case when jsonb_typeof(payload->'items') = 'array' then jsonb_array_length(payload->'items') between ${PRESCRIPTION_ITEMS.min} and ${PRESCRIPTION_ITEMS.max} else false end and ${prescriptionTypeShape})`,
  `(kind = 'certificate' and payload->>'startDate' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and case when jsonb_typeof(payload->'days') = 'number' then (payload->>'days')::numeric between ${CERTIFICATE_DAYS.min} and ${CERTIFICATE_DAYS.max} and (payload->>'days')::numeric % 1 = 0 else false end and payload->'includeCid' in ('true', 'false') and jsonb_typeof(payload->'cid') = case when payload->'includeCid' = 'true' then 'string' else 'null' end)`,
  `(kind = 'attendance_declaration' and jsonb_typeof(payload->'startsAt') = 'string' and jsonb_typeof(payload->'endsAt') = 'string')`,
].join(' or ');

export const clinicalDocuments = pgTable(
  'clinical_documents',
  {
    id: uuidv7Id(),
    bookingId: uuid('booking_id').notNull(),
    bookingKind: text('booking_kind', { enum: bookingKinds }).notNull().default('appointment'),
    doctorId: uuid('doctor_id').notNull(),
    patientId: uuid('patient_id').notNull(),
    kind: text('kind', { enum: clinicalDocumentKinds }).notNull(),
    payload: jsonb('payload').$type<ClinicalDocumentPayload>().notNull(),
    verificationCode: text('verification_code').notNull(),
    locale: text('locale', { enum: locales }).notNull(),
    issuedAt: timestamptz('issued_at').notNull(),
    revokedAt: timestamptz('revoked_at'),
    revokeReason: text('revoke_reason'),
  },
  (table) => [
    foreignKey({
      name: 'clinical_documents_booking_kind_fkey',
      columns: [table.bookingId, table.bookingKind],
      foreignColumns: [bookings.id, bookings.kind],
    }).onDelete('restrict'),
    foreignKey({
      name: 'clinical_documents_doctor_id_fkey',
      columns: [table.doctorId],
      foreignColumns: [doctorProfiles.userId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'clinical_documents_patient_id_fkey',
      columns: [table.patientId],
      foreignColumns: [users.id],
    }).onDelete('restrict'),
    unique('clinical_documents_verification_code_key').on(table.verificationCode),
    index('clinical_documents_booking_id_issued_at_idx').on(table.bookingId, table.issuedAt.desc(), table.id.desc()),
    index('clinical_documents_patient_id_issued_at_idx').on(table.patientId, table.issuedAt.desc(), table.id.desc()),
    check('clinical_documents_booking_kind_check', sql`booking_kind = 'appointment'`),
    check('clinical_documents_kind_check', isOneOf('kind', clinicalDocumentKinds)),
    check('clinical_documents_locale_check', isOneOf('locale', locales)),
    check(
      'clinical_documents_verification_code_check',
      sql.raw(`verification_code ~ '${DOCUMENT_CODE_PATTERN}'`),
    ),
    check(
      'clinical_documents_payload_check',
      sql.raw(
        `jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= ${MAX_DOCUMENT_PAYLOAD_BYTES} and coalesce((${payloadShape}), false)`,
      ),
    ),
    check(
      'clinical_documents_revocation_check',
      sql`(revoked_at is null) = (revoke_reason is null) and (revoked_at is null or revoked_at >= issued_at)`,
    ),
    check(
      'clinical_documents_revoke_reason_check',
      sql.raw(`char_length(revoke_reason) between 1 and ${MAX_DOCUMENT_REVOKE_REASON}`),
    ),
    check('clinical_documents_not_self_check', sql`doctor_id <> patient_id`),
  ],
);
