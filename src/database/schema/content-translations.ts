import { sql } from 'drizzle-orm';
import { check, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';
import { isOneOf, timestamps } from './columns.js';
import { MAX_ANNOUNCEMENT_BODY, MAX_ANNOUNCEMENT_TITLE } from './announcements.js';
import { MAX_ASSISTANT_TRANSLATION } from './assistant.js';
import { MAX_REPORT_TRANSLATION } from './exam-results.js';
import { locales } from './locales.js';
import { MAX_CLINICAL_TRANSLATION } from './visit-records.js';

export const translatableEntities = ['specialty', 'unit', 'exam_type', 'announcement'] as const;
export type TranslatableEntity = (typeof translatableEntities)[number];

export const machineEntities = [
  'booking',
  'doctor_time_off',
  'exam_result',
  'unit_closure',
  'visit_rating',
  'clinical_note_version',
  'exam_request',
  'follow_up',
  'clinical_note_addendum',
  'allergy',
  'medication',
  'icd_code',
  'clinical_document',
  'assistant_message',
  'audit_log',
] as const;
export type MachineEntity = (typeof machineEntities)[number];

export const hashedFieldPrefixes = {
  exam_result: ['item', 'value', 'image', 'range', 'report'],
  clinical_document: ['medication', 'dosage', 'instructions', 'quantity'],
  assistant_message: ['card', 'suggestion'],
} as const satisfies Partial<Record<MachineEntity, readonly string[]>>;

export type HashedEntity = keyof typeof hashedFieldPrefixes;
export type HashedPrefix<E extends HashedEntity = HashedEntity> = (typeof hashedFieldPrefixes)[E][number];

const contentEntities = [...translatableEntities, ...machineEntities] as const;
export type ContentEntity = (typeof contentEntities)[number];

export const translationOrigins = ['human', 'machine'] as const;
export type TranslationOrigin = (typeof translationOrigins)[number];

export const translatableFields = {
  specialty: { name: 'name' },
  unit: { name: 'name' },
  exam_type: { name: 'name', preparationNotes: 'preparation_notes' },
  announcement: { title: 'title', body: 'body' },
} as const satisfies Record<TranslatableEntity, Record<string, string>>;

export type TranslatableField<E extends TranslatableEntity> = keyof (typeof translatableFields)[E] & string;

export const MAX_TRANSLATION_TEXT = 1000;
export const MAX_MACHINE_TEXT = 2000;
const MAX_CATALOG_NAME = 80;

const reviewedUpTo = (limit: number) =>
  `(char_length(text) <= ${limit} or (origin = 'machine' and char_length(text) <= ${MAX_MACHINE_TEXT}))`;
const machineText = `char_length(text) <= ${MAX_MACHINE_TEXT}`;
const hashed = (...prefixes: readonly string[]) => `field ~ '^(${prefixes.join('|')}):[0-9a-f]{64}$'`;

export const contentTranslations = pgTable(
  'content_translations',
  {
    entityType: text('entity_type', { enum: contentEntities }).notNull(),
    entityId: uuid('entity_id').notNull(),
    field: text('field').notNull(),
    locale: text('locale', { enum: locales }).notNull(),
    text: text('text').notNull(),
    origin: text('origin', { enum: translationOrigins }).notNull(),
    sourceLocale: text('source_locale', { enum: locales }).notNull(),
    sourceHash: text('source_hash').notNull(),
    glossaryHash: text('glossary_hash'),
    ...timestamps(),
  },
  (table) => [
    primaryKey({
      name: 'content_translations_pkey',
      columns: [table.entityType, table.entityId, table.field, table.locale],
    }),
    check('content_translations_entity_type_check', isOneOf('entity_type', contentEntities)),
    check(
      'content_translations_field_check',
      sql.raw(
        [
          `(entity_type in ('specialty', 'unit', 'exam_type') and field = 'name' and ${reviewedUpTo(MAX_CATALOG_NAME)})`,
          `(entity_type = 'exam_type' and field = 'preparation_notes' and ${reviewedUpTo(MAX_TRANSLATION_TEXT)})`,
          `(entity_type = 'announcement' and field = 'title' and ${reviewedUpTo(MAX_ANNOUNCEMENT_TITLE)})`,
          `(entity_type = 'announcement' and field = 'body' and ${reviewedUpTo(MAX_ANNOUNCEMENT_BODY)})`,
          `(entity_type = 'booking' and field in ('notes', 'cancel_reason') and ${machineText})`,
          `(entity_type = 'doctor_time_off' and field = 'reason' and ${machineText})`,
          `(entity_type = 'exam_result' and ${hashed('item', 'value', 'image', 'range')} and ${machineText})`,
          `(entity_type = 'exam_result' and ${hashed('report')} and char_length(text) <= ${MAX_REPORT_TRANSLATION})`,
          `(entity_type = 'unit_closure' and field = 'reason' and ${machineText})`,
          `(entity_type = 'visit_rating' and field = 'comment' and ${machineText})`,
          `(entity_type = 'clinical_note_version' and field in ('chief_complaint', 'findings', 'plan', 'patient_instructions', 'assessment') and char_length(text) <= ${MAX_CLINICAL_TRANSLATION})`,
          `(entity_type in ('exam_request', 'follow_up') and field = 'note' and ${machineText})`,
          `(entity_type = 'clinical_note_addendum' and field = 'text' and char_length(text) <= ${MAX_CLINICAL_TRANSLATION})`,
          `(entity_type = 'allergy' and field in ('substance', 'reaction') and ${machineText})`,
          `(entity_type = 'medication' and field in ('instructions', 'dose') and ${machineText})`,
          `(entity_type = 'icd_code' and field = 'name' and ${machineText})`,
          `(entity_type = 'clinical_document' and (${hashed(...hashedFieldPrefixes.clinical_document)} or field in ('note', 'revoke_reason')) and ${machineText})`,
          `(entity_type = 'assistant_message' and field = 'text' and char_length(text) <= ${MAX_ASSISTANT_TRANSLATION})`,
          `(entity_type = 'assistant_message' and ${hashed(...hashedFieldPrefixes.assistant_message)} and ${machineText})`,
          `(entity_type = 'audit_log' and field in ('title', 'name') and ${machineText})`,
        ].join(' or '),
      ),
    ),
    check('content_translations_locale_check', isOneOf('locale', locales)),
    check('content_translations_source_locale_check', isOneOf('source_locale', locales)),
    check('content_translations_locales_check', sql`source_locale <> locale`),
    check('content_translations_origin_check', isOneOf('origin', translationOrigins)),
    check(
      'content_translations_machine_only_check',
      sql`not (${isOneOf('entity_type', machineEntities)}) or origin = 'machine'`,
    ),
    check('content_translations_text_check', sql.raw(`text ~ '\\S'`)),
    check('content_translations_source_hash_check', sql`source_hash ~ '^[0-9a-f]{64}$'`),
    check('content_translations_glossary_hash_check', sql`glossary_hash ~ '^[0-9a-f]{64}$'`),
    check('content_translations_glossary_hash_origin_check', sql`origin = 'machine' or glossary_hash is null`),
  ],
);
