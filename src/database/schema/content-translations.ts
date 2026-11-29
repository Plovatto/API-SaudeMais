import { sql } from 'drizzle-orm';
import { check, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';
import { isOneOf, timestamps } from './columns.js';
import { MAX_ANNOUNCEMENT_BODY, MAX_ANNOUNCEMENT_TITLE } from './announcements.js';
import { locales } from './locales.js';

export const translatableEntities = ['specialty', 'unit', 'exam_type', 'announcement'] as const;
export type TranslatableEntity = (typeof translatableEntities)[number];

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
const MAX_CATALOG_NAME = 80;

export const contentTranslations = pgTable(
  'content_translations',
  {
    entityType: text('entity_type', { enum: translatableEntities }).notNull(),
    entityId: uuid('entity_id').notNull(),
    field: text('field').notNull(),
    locale: text('locale', { enum: locales }).notNull(),
    text: text('text').notNull(),
    origin: text('origin', { enum: translationOrigins }).notNull(),
    sourceLocale: text('source_locale', { enum: locales }).notNull(),
    sourceHash: text('source_hash').notNull(),
    ...timestamps(),
  },
  (table) => [
    primaryKey({
      name: 'content_translations_pkey',
      columns: [table.entityType, table.entityId, table.field, table.locale],
    }),
    check('content_translations_entity_type_check', isOneOf('entity_type', translatableEntities)),
    check(
      'content_translations_field_check',
      sql.raw(
        [
          `(entity_type in ('specialty', 'unit', 'exam_type') and field = 'name' and char_length(text) <= ${MAX_CATALOG_NAME})`,
          `(entity_type = 'exam_type' and field = 'preparation_notes' and char_length(text) <= ${MAX_TRANSLATION_TEXT})`,
          `(entity_type = 'announcement' and field = 'title' and char_length(text) <= ${MAX_ANNOUNCEMENT_TITLE})`,
          `(entity_type = 'announcement' and field = 'body' and char_length(text) <= ${MAX_ANNOUNCEMENT_BODY})`,
        ].join(' or '),
      ),
    ),
    check('content_translations_locale_check', isOneOf('locale', locales)),
    check('content_translations_source_locale_check', isOneOf('source_locale', locales)),
    check('content_translations_locales_check', sql`source_locale <> locale`),
    check('content_translations_origin_check', isOneOf('origin', translationOrigins)),
    check('content_translations_text_check', sql.raw(`text ~ '\\S'`)),
    check('content_translations_source_hash_check', sql`source_hash ~ '^[0-9a-f]{64}$'`),
  ],
);
