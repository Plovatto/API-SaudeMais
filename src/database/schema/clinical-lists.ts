import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  index,
  pgTable,
  text,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
  type ExtraConfigColumn,
} from 'drizzle-orm/pg-core';
import { bookings } from './bookings.js';
import { clinicalDocuments } from './clinical-documents.js';
import { citext, hasText, isOneOf, timestamps, timestamptz, uuidv7Id } from './columns.js';
import { doctorProfiles } from './doctor-profiles.js';
import { diagnosisVerifications, icdCodes } from './icd-codes.js';
import { sourceLocaleCheck, sourceLocaleColumn } from './locales.js';
import { users } from './users.js';
import { appointmentKind } from './visit-records.js';

export const entrySources = ['patient', 'doctor'] as const;
export type EntrySource = (typeof entrySources)[number];
export const allergyCategories = ['medication', 'food', 'environment', 'other'] as const;
export type AllergyCategory = (typeof allergyCategories)[number];
export const allergySeverities = ['mild', 'moderate', 'severe'] as const;
export type AllergySeverity = (typeof allergySeverities)[number];
export const allergyStatementStatuses = ['no_known_allergies'] as const;
export const problemStatuses = ['active', 'resolved'] as const;
export type ProblemStatus = (typeof problemStatuses)[number];
export const problemVerifications = diagnosisVerifications;
export type ProblemVerification = (typeof problemVerifications)[number];
export const medicationStatuses = ['in_use', 'stopped'] as const;
export type MedicationStatus = (typeof medicationStatuses)[number];

export const CLINICAL_LIST_LIMITS = {
  substance: 120,
  reaction: 500,
  medicationName: 120,
  dose: 60,
  instructions: 300,
} as const;

const required = (column: string, limit: number) =>
  sql.raw(`char_length(${column}) between 1 and ${limit} and ${column} ~ '\\S'`);

const reportedColumns = () => ({
  patientId: uuid('patient_id').notNull(),
  source: text('source', { enum: entrySources }).notNull(),
  sourceLocale: sourceLocaleColumn(),
  recordedBy: uuid('recorded_by').notNull(),
  confirmedBy: uuid('confirmed_by'),
  confirmedAt: timestamptz('confirmed_at'),
  removedBy: uuid('removed_by'),
  removedAt: timestamptz('removed_at'),
  ...timestamps(),
});

interface ReportedTable {
  id: ExtraConfigColumn;
  patientId: AnyPgColumn;
  recordedBy: AnyPgColumn;
  confirmedBy: AnyPgColumn;
  removedBy: AnyPgColumn;
  createdAt: ExtraConfigColumn;
}

const userKey = (name: string, column: AnyPgColumn, target: AnyPgColumn = users.id) =>
  foreignKey({ name, columns: [column], foreignColumns: [target] }).onDelete('restrict');

const reportedConstraints = (name: string, table: ReportedTable) => [
  userKey(`${name}_patient_id_fkey`, table.patientId),
  userKey(`${name}_recorded_by_fkey`, table.recordedBy),
  userKey(`${name}_confirmed_by_fkey`, table.confirmedBy, doctorProfiles.userId),
  userKey(`${name}_removed_by_fkey`, table.removedBy),
  index(`${name}_patient_id_created_at_idx`)
    .on(table.patientId, table.createdAt.desc(), table.id.desc())
    .where(sql`removed_at is null`),
  check(`${name}_source_check`, isOneOf('source', entrySources)),
  sourceLocaleCheck(name),
  check(
    `${name}_confirmation_check`,
    sql`(confirmed_by is null) = (confirmed_at is null) and (confirmed_at is null or confirmed_at >= created_at)`,
  ),
  check(
    `${name}_removal_check`,
    sql`(removed_by is null) = (removed_at is null) and (removed_at is null or removed_at >= coalesce(confirmed_at, created_at))`,
  ),
  check(
    `${name}_source_rules_check`,
    sql`coalesce((source = 'doctor' and confirmed_by = recorded_by and confirmed_at = created_at) or (source = 'patient' and recorded_by = patient_id), false)`,
  ),
  check(`${name}_not_self_check`, sql`confirmed_by <> patient_id`),
];

export const allergies = pgTable(
  'allergies',
  {
    id: uuidv7Id(),
    substance: citext('substance').notNull(),
    category: text('category', { enum: allergyCategories }).notNull(),
    severity: text('severity', { enum: allergySeverities }).notNull(),
    reaction: text('reaction'),
    ...reportedColumns(),
  },
  (table) => [
    ...reportedConstraints('allergies', table),
    uniqueIndex('allergies_patient_id_substance_key')
      .on(table.patientId, table.substance)
      .where(sql`removed_at is null`),
    check(
      'allergies_substance_check',
      sql`${required('substance', CLINICAL_LIST_LIMITS.substance)} and substance = btrim(substance)`,
    ),
    check('allergies_category_check', isOneOf('category', allergyCategories)),
    check('allergies_severity_check', isOneOf('severity', allergySeverities)),
    check('allergies_reaction_check', hasText('reaction', CLINICAL_LIST_LIMITS.reaction)),
  ],
);

export const allergyStatements = pgTable(
  'allergy_statements',
  {
    patientId: uuid('patient_id').primaryKey(),
    status: text('status', { enum: allergyStatementStatuses }).notNull(),
    source: text('source', { enum: entrySources }).notNull(),
    recordedBy: uuid('recorded_by').notNull(),
    ...timestamps(),
  },
  (table) => [
    userKey('allergy_statements_patient_id_fkey', table.patientId),
    userKey('allergy_statements_recorded_by_fkey', table.recordedBy),
    check('allergy_statements_status_check', isOneOf('status', allergyStatementStatuses)),
    check('allergy_statements_source_check', isOneOf('source', entrySources)),
    check(
      'allergy_statements_source_rules_check',
      sql`(source = 'patient') = (recorded_by = patient_id)`,
    ),
  ],
);

export const problems = pgTable(
  'problems',
  {
    id: uuidv7Id(),
    patientId: uuid('patient_id').notNull(),
    icdCodeId: uuid('icd_code_id').notNull(),
    clinicalStatus: text('clinical_status', { enum: problemStatuses }).notNull(),
    resolvedOn: date('resolved_on', { mode: 'string' }),
    verification: text('verification', { enum: problemVerifications }).notNull(),
    onsetOn: date('onset_on', { mode: 'string' }),
    recordedBy: uuid('recorded_by').notNull(),
    originBookingId: uuid('origin_booking_id'),
    originBookingKind: appointmentKind('origin_booking_kind'),
    removedBy: uuid('removed_by'),
    removedAt: timestamptz('removed_at'),
    ...timestamps(),
  },
  (table) => [
    userKey('problems_patient_id_fkey', table.patientId),
    userKey('problems_recorded_by_fkey', table.recordedBy, doctorProfiles.userId),
    userKey('problems_removed_by_fkey', table.removedBy),
    foreignKey({
      name: 'problems_icd_code_id_fkey',
      columns: [table.icdCodeId],
      foreignColumns: [icdCodes.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'problems_origin_booking_fkey',
      columns: [table.originBookingId, table.originBookingKind, table.patientId],
      foreignColumns: [bookings.id, bookings.kind, bookings.patientId],
    }).onDelete('restrict'),
    index('problems_patient_id_created_at_idx')
      .on(table.patientId, table.createdAt.desc(), table.id.desc())
      .where(sql`removed_at is null`),
    uniqueIndex('problems_patient_id_icd_code_id_key')
      .on(table.patientId, table.icdCodeId)
      .where(sql`removed_at is null and clinical_status = 'active'`),
    check('problems_clinical_status_check', isOneOf('clinical_status', problemStatuses)),
    check('problems_verification_check', isOneOf('verification', problemVerifications)),
    check('problems_origin_booking_kind_check', sql`origin_booking_kind = 'appointment'`),
    check(
      'problems_resolution_check',
      sql`(clinical_status = 'resolved') = (resolved_on is not null) and (resolved_on is null or onset_on is null or resolved_on >= onset_on)`,
    ),
    check(
      'problems_removal_check',
      sql`(removed_by is null) = (removed_at is null) and (removed_at is null or removed_at >= created_at)`,
    ),
    check('problems_not_self_check', sql`recorded_by <> patient_id`),
  ],
);

export const medications = pgTable(
  'medications',
  {
    id: uuidv7Id(),
    name: text('name').notNull(),
    dose: text('dose'),
    instructions: text('instructions'),
    startedOn: date('started_on', { mode: 'string' }),
    status: text('status', { enum: medicationStatuses }).notNull(),
    stoppedOn: date('stopped_on', { mode: 'string' }),
    endsOn: date('ends_on', { mode: 'string' }),
    originDocumentId: uuid('origin_document_id'),
    ...reportedColumns(),
  },
  (table) => [
    ...reportedConstraints('medications', table),
    check('medications_name_check', required('name', CLINICAL_LIST_LIMITS.medicationName)),
    check('medications_dose_check', hasText('dose', CLINICAL_LIST_LIMITS.dose)),
    check('medications_instructions_check', hasText('instructions', CLINICAL_LIST_LIMITS.instructions)),
    check('medications_status_check', isOneOf('status', medicationStatuses)),
    check(
      'medications_stop_check',
      sql`(status = 'stopped') = (stopped_on is not null) and (stopped_on is null or started_on is null or stopped_on >= started_on)`,
    ),
    check('medications_end_check', sql`ends_on is null or started_on is null or ends_on >= started_on`),
    foreignKey({
      name: 'medications_origin_document_id_fkey',
      columns: [table.originDocumentId],
      foreignColumns: [clinicalDocuments.id],
    }).onDelete('restrict'),
    index('medications_origin_document_id_idx')
      .on(table.originDocumentId)
      .where(sql`origin_document_id is not null`),
  ],
);
