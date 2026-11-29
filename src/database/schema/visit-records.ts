import { sql } from 'drizzle-orm';
import { check, date, foreignKey, index, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';
import { bookingKinds, bookings } from './bookings.js';
import { examTypes, specialties } from './catalog.js';
import { timestamps, uuidv7Id } from './columns.js';
import { detectedLocaleColumn, sourceLocaleCheck, sourceLocaleColumn } from './locales.js';

export const NOTE_LIMITS = {
  chiefComplaint: 2000,
  findings: 4000,
  plan: 4000,
  patientInstructions: 2000,
} as const;
export const REQUEST_NOTE_LIMIT = 500;
export const MAX_CLINICAL_TRANSLATION = 8000;

const appointmentKind = (column: string) =>
  text(column, { enum: bookingKinds }).notNull().default('appointment');

const hasText = (column: string, limit: number) =>
  sql.raw(`${column} is null or (char_length(${column}) <= ${limit} and ${column} ~ '\\S')`);

export const clinicalNotes = pgTable(
  'clinical_notes',
  {
    bookingId: uuid('booking_id').primaryKey(),
    bookingKind: appointmentKind('booking_kind'),
    chiefComplaint: text('chief_complaint'),
    findings: text('findings'),
    plan: text('plan'),
    patientInstructions: text('patient_instructions'),
    sourceLocale: sourceLocaleColumn(),
    ...timestamps(),
  },
  (table) => [
    foreignKey({
      name: 'clinical_notes_booking_kind_fkey',
      columns: [table.bookingId, table.bookingKind],
      foreignColumns: [bookings.id, bookings.kind],
    }).onDelete('restrict'),
    check('clinical_notes_booking_kind_check', sql`booking_kind = 'appointment'`),
    check('clinical_notes_chief_complaint_check', hasText('chief_complaint', NOTE_LIMITS.chiefComplaint)),
    check('clinical_notes_findings_check', hasText('findings', NOTE_LIMITS.findings)),
    check('clinical_notes_plan_check', hasText('plan', NOTE_LIMITS.plan)),
    check(
      'clinical_notes_patient_instructions_check',
      hasText('patient_instructions', NOTE_LIMITS.patientInstructions),
    ),
    check(
      'clinical_notes_present_check',
      sql`coalesce(chief_complaint, findings, plan, patient_instructions) is not null`,
    ),
    sourceLocaleCheck('clinical_notes'),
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
