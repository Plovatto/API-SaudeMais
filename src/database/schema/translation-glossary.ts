import { sql } from 'drizzle-orm';
import { boolean, check, foreignKey, pgTable, primaryKey, smallint, text, unique, uuid } from 'drizzle-orm/pg-core';
import { translationLanguages } from '../../translation/languages.js';
import { isOneOf, timestamps, uuidv7Id } from './columns.js';
import { users } from './users.js';

export const MAX_GLOSSARY_ENTRIES = 300;
export const MAX_GLOSSARY_TERMS = 8;
export const MAX_GLOSSARY_TERM = 80;
export const MAX_BUILT_IN_KEY = 80;
export const BUILT_IN_KEY_PATTERN = '^[a-z0-9]+(-[a-z0-9]+)*$';

export const translationGlossaryEntries = pgTable(
  'translation_glossary_entries',
  {
    id: uuidv7Id(),
    builtInKey: text('built_in_key'),
    active: boolean('active').notNull().default(true),
    createdBy: uuid('created_by'),
    updatedBy: uuid('updated_by'),
    ...timestamps(),
  },
  (table) => [
    unique('translation_glossary_entries_built_in_key_key').on(table.builtInKey),
    foreignKey({
      name: 'translation_glossary_entries_created_by_fkey',
      columns: [table.createdBy],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    foreignKey({
      name: 'translation_glossary_entries_updated_by_fkey',
      columns: [table.updatedBy],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    check(
      'translation_glossary_entries_built_in_key_check',
      sql.raw(`built_in_key ~ '${BUILT_IN_KEY_PATTERN}' and char_length(built_in_key) <= ${MAX_BUILT_IN_KEY}`),
    ),
  ],
);

export const translationGlossaryTerms = pgTable(
  'translation_glossary_terms',
  {
    entryId: uuid('entry_id').notNull(),
    language: text('language', { enum: translationLanguages }).notNull(),
    position: smallint('position').notNull(),
    term: text('term').notNull(),
    folded: text('folded').notNull(),
  },
  (table) => [
    primaryKey({ name: 'translation_glossary_terms_pkey', columns: [table.entryId, table.language, table.position] }),
    unique('translation_glossary_terms_language_folded_key').on(table.language, table.folded),
    foreignKey({
      name: 'translation_glossary_terms_entry_id_fkey',
      columns: [table.entryId],
      foreignColumns: [translationGlossaryEntries.id],
    }).onDelete('cascade'),
    check('translation_glossary_terms_language_check', isOneOf('language', translationLanguages)),
    check('translation_glossary_terms_position_check', sql.raw(`position between 0 and ${MAX_GLOSSARY_TERMS - 1}`)),
    check(
      'translation_glossary_terms_term_check',
      sql.raw(`char_length(term) between 1 and ${MAX_GLOSSARY_TERM} and term ~ '\\S'`),
    ),
    check(
      'translation_glossary_terms_folded_check',
      sql.raw(`char_length(folded) between 1 and ${MAX_GLOSSARY_TERM} and folded ~ '\\S'`),
    ),
  ],
);
