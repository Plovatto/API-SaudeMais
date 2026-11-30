import { sql } from 'drizzle-orm';
import { check, date, foreignKey, index, integer, pgTable, primaryKey, text, unique, uuid } from 'drizzle-orm/pg-core';
import { bookingKinds, bookings } from './bookings.js';
import { examTypes, specialties } from './catalog.js';
import { hasText, isOneOf, timestamps, timestamptz, uuidv7Id } from './columns.js';
import { diagnosisVerifications, icdCodes } from './icd-codes.js';
import { detectedLocaleColumn, sourceLocaleCheck, sourceLocaleColumn } from './locales.js';
import { users } from './users.js';

export const NOTE_LIMITS = {
  chiefComplaint: 2000,
  findings: 4000,
  plan: 4000,
  patientInstructions: 2000,
  assessment: 4000,
} as const;
export const MAX_NOTE_VERSIONS = 20;
export const MAX_ADDENDA = 20;
export const ADDENDUM_LIMIT = 2000;
export const MAX_DIAGNOSES = 3;
export const REQUEST_NOTE_LIMIT = 500;
export const MAX_CLINICAL_TRANSLATION = 8000;

export const appointmentKind = (column: string) =>
  text(column, { enum: bookingKinds }).notNull().default('appointment');

const noteTextColumns = () => ({
  chiefComplaint: text('chief_complaint'),
  findings: text('findings'),
  plan: text('plan'),
  patientInstructions: text('patient_instructions'),
  assessment: text('assessment'),
});

export const clinicalNoteVersions = pgTable(
  'clinical_note_versions',
  {
    id: uuid('id').notNull().default(sql`uuidv7()`),
    bookingId: uuid('booking_id').notNull(),
    bookingKind: appointmentKind('booking_kind'),
    version: integer('version').notNull(),
    priorVersion: integer('prior_version').generatedAlwaysAs(sql`nullif(version - 1, 0)`),
    authorId: uuid('author_id').notNull(),
    ...noteTextColumns(),
    sourceLocale: sourceLocaleColumn(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'clinical_note_versions_pkey', columns: [table.bookingId, table.version] }),
    unique('clinical_note_versions_id_key').on(table.id),
    foreignKey({
      name: 'clinical_note_versions_booking_kind_fkey',
      columns: [table.bookingId, table.bookingKind],
      foreignColumns: [bookings.id, bookings.kind],
    }).onDelete('restrict'),
    foreignKey({
      name: 'clinical_note_versions_prior_version_fkey',
      columns: [table.bookingId, table.priorVersion],
      foreignColumns: [table.bookingId, table.version],
    }).onDelete('restrict'),
    foreignKey({
      name: 'clinical_note_versions_author_id_fkey',
      columns: [table.authorId],
      foreignColumns: [users.id],
    }).onDelete('restrict'),
    check('clinical_note_versions_booking_kind_check', sql`booking_kind = 'appointment'`),
    check('clinical_note_versions_version_check', sql.raw(`version between 1 and ${MAX_NOTE_VERSIONS}`)),
    check('clinical_note_versions_chief_complaint_check', hasText('chief_complaint', NOTE_LIMITS.chiefComplaint)),
    check('clinical_note_versions_findings_check', hasText('findings', NOTE_LIMITS.findings)),
    check('clinical_note_versions_plan_check', hasText('plan', NOTE_LIMITS.plan)),
    check(
      'clinical_note_versions_patient_instructions_check',
      hasText('patient_instructions', NOTE_LIMITS.patientInstructions),
    ),
    check('clinical_note_versions_assessment_check', hasText('assessment', NOTE_LIMITS.assessment)),
    check(
      'clinical_note_versions_present_check',
      sql`coalesce(chief_complaint, findings, plan, patient_instructions, assessment) is not null`,
    ),
    sourceLocaleCheck('clinical_note_versions'),
  ],
);

export const clinicalNotes = pgTable(
  'clinical_notes',
  {
    bookingId: uuid('booking_id').primaryKey(),
    bookingKind: appointmentKind('booking_kind'),
    version: integer('version').notNull().default(1),
    ...timestamps(),
  },
  (table) => [
    foreignKey({
      name: 'clinical_notes_booking_kind_fkey',
      columns: [table.bookingId, table.bookingKind],
      foreignColumns: [bookings.id, bookings.kind],
    }).onDelete('restrict'),
    foreignKey({
      name: 'clinical_notes_booking_id_version_fkey',
      columns: [table.bookingId, table.version],
      foreignColumns: [clinicalNoteVersions.bookingId, clinicalNoteVersions.version],
    }).onDelete('restrict'),
    check('clinical_notes_booking_kind_check', sql`booking_kind = 'appointment'`),
  ],
);

export const clinicalNoteDiagnoses = pgTable(
  'clinical_note_diagnoses',
  {
    bookingId: uuid('booking_id').notNull(),
    version: integer('version').notNull(),
    position: integer('position').notNull(),
    icdCodeId: uuid('icd_code_id').notNull(),
    verification: text('verification', { enum: diagnosisVerifications }).notNull(),
  },
  (table) => [
    primaryKey({ name: 'clinical_note_diagnoses_pkey', columns: [table.bookingId, table.version, table.position] }),
    unique('clinical_note_diagnoses_booking_id_version_icd_code_id_key').on(
      table.bookingId,
      table.version,
      table.icdCodeId,
    ),
    foreignKey({
      name: 'clinical_note_diagnoses_booking_id_version_fkey',
      columns: [table.bookingId, table.version],
      foreignColumns: [clinicalNoteVersions.bookingId, clinicalNoteVersions.version],
    }).onDelete('restrict'),
    foreignKey({
      name: 'clinical_note_diagnoses_icd_code_id_fkey',
      columns: [table.icdCodeId],
      foreignColumns: [icdCodes.id],
    }).onDelete('restrict'),
    index('clinical_note_diagnoses_icd_code_id_idx').on(table.icdCodeId),
    check('clinical_note_diagnoses_position_check', sql.raw(`position between 1 and ${MAX_DIAGNOSES}`)),
    check('clinical_note_diagnoses_verification_check', isOneOf('verification', diagnosisVerifications)),
  ],
);

export const clinicalNoteAddenda = pgTable(
  'clinical_note_addenda',
  {
    id: uuidv7Id(),
    bookingId: uuid('booking_id').notNull(),
    bookingKind: appointmentKind('booking_kind'),
    authorId: uuid('author_id').notNull(),
    text: text('text').notNull(),
    sourceLocale: sourceLocaleColumn(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'clinical_note_addenda_booking_kind_fkey',
      columns: [table.bookingId, table.bookingKind],
      foreignColumns: [bookings.id, bookings.kind],
    }).onDelete('restrict'),
    foreignKey({
      name: 'clinical_note_addenda_author_id_fkey',
      columns: [table.authorId],
      foreignColumns: [users.id],
    }).onDelete('restrict'),
    index('clinical_note_addenda_booking_id_created_at_idx').on(table.bookingId, table.createdAt, table.id),
    check('clinical_note_addenda_booking_kind_check', sql`booking_kind = 'appointment'`),
    check('clinical_note_addenda_text_check', hasText('text', ADDENDUM_LIMIT)),
    sourceLocaleCheck('clinical_note_addenda'),
  ],
);

export const examRequests = pgTable(
  'exam_requests',
  {
    id: uuidv7Id(),
    bookingId: uuid('booking_id').notNull(),
    bookingKind: appointmentKind('booking_kind'),
    patientId: uuid('patient_id').notNull(),
    examTypeId: uuid('exam_type_id').notNull(),
    note: text('note'),
    noteSourceLocale: detectedLocaleColumn('note_source_locale'),
    fulfilledBookingId: uuid('fulfilled_booking_id'),
    fulfilledBookingKind: text('fulfilled_booking_kind', { enum: bookingKinds }).notNull().default('exam'),
    ...timestamps(),
  },
  (table) => [
    foreignKey({
      name: 'exam_requests_booking_fkey',
      columns: [table.bookingId, table.bookingKind, table.patientId],
      foreignColumns: [bookings.id, bookings.kind, bookings.patientId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'exam_requests_fulfilled_booking_fkey',
      columns: [table.fulfilledBookingId, table.fulfilledBookingKind, table.patientId],
      foreignColumns: [bookings.id, bookings.kind, bookings.patientId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'exam_requests_exam_type_id_fkey',
      columns: [table.examTypeId],
      foreignColumns: [examTypes.id],
    }).onDelete('restrict'),
    unique('exam_requests_fulfilled_booking_id_key').on(table.fulfilledBookingId),
    unique('exam_requests_booking_exam_type_key').on(table.bookingId, table.examTypeId),
    index('exam_requests_patient_id_created_at_idx').on(table.patientId, table.createdAt.desc()),
    check('exam_requests_booking_kind_check', sql`booking_kind = 'appointment'`),
    check('exam_requests_fulfilled_booking_kind_check', sql`fulfilled_booking_kind = 'exam'`),
    check('exam_requests_note_check', hasText('note', REQUEST_NOTE_LIMIT)),
    sourceLocaleCheck('exam_requests', 'note_source_locale'),
    check('exam_requests_source_locales_check', sql`note is not null or note_source_locale is null`),
  ],
);

export const followUpRecommendations = pgTable(
  'follow_up_recommendations',
  {
    bookingId: uuid('booking_id').primaryKey(),
    bookingKind: appointmentKind('booking_kind'),
    patientId: uuid('patient_id').notNull(),
    specialtyId: uuid('specialty_id').notNull(),
    dueOn: date('due_on', { mode: 'string' }).notNull(),
    note: text('note'),
    noteSourceLocale: detectedLocaleColumn('note_source_locale'),
    fulfilledBookingId: uuid('fulfilled_booking_id'),
    fulfilledBookingKind: appointmentKind('fulfilled_booking_kind'),
    ...timestamps(),
  },
  (table) => [
    foreignKey({
      name: 'follow_up_recommendations_booking_fkey',
      columns: [table.bookingId, table.bookingKind, table.patientId],
      foreignColumns: [bookings.id, bookings.kind, bookings.patientId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'follow_up_recommendations_fulfilled_booking_fkey',
      columns: [table.fulfilledBookingId, table.fulfilledBookingKind, table.patientId],
      foreignColumns: [bookings.id, bookings.kind, bookings.patientId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'follow_up_recommendations_specialty_id_fkey',
      columns: [table.specialtyId],
      foreignColumns: [specialties.id],
    }).onDelete('restrict'),
    unique('follow_up_recommendations_fulfilled_booking_id_key').on(table.fulfilledBookingId),
    index('follow_up_recommendations_patient_id_due_on_idx').on(table.patientId, table.dueOn),
    check('follow_up_recommendations_booking_kind_check', sql`booking_kind = 'appointment'`),
    check('follow_up_recommendations_fulfilled_booking_kind_check', sql`fulfilled_booking_kind = 'appointment'`),
    check('follow_up_recommendations_not_self_check', sql`fulfilled_booking_id <> booking_id`),
    check('follow_up_recommendations_note_check', hasText('note', REQUEST_NOTE_LIMIT)),
    sourceLocaleCheck('follow_up_recommendations', 'note_source_locale'),
    check(
      'follow_up_recommendations_source_locales_check',
      sql`note is not null or note_source_locale is null`,
    ),
  ],
);
