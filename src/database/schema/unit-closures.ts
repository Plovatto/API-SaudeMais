import { sql } from 'drizzle-orm';
import { check, date, foreignKey, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';
import { isOneOf, timestamptz, uuidv7Id } from './columns.js';
import { units } from './catalog.js';
import { detectedLocaleColumn, sourceLocaleCheck } from './locales.js';
import { users } from './users.js';

export const closureKinds = ['holiday', 'maintenance', 'other'] as const;
export type ClosureKind = (typeof closureKinds)[number];

export const MAX_CLOSURE_REASON = 200;
export const MAX_CLOSURE_DAYS = 60;

export const unitClosures = pgTable(
  'unit_closures',
  {
    id: uuidv7Id(),
    unitId: uuid('unit_id'),
    startsOn: date('starts_on', { mode: 'string' }).notNull(),
    endsOn: date('ends_on', { mode: 'string' }).notNull(),
    kind: text('kind', { enum: closureKinds }).notNull(),
    reason: text('reason').notNull(),
    sourceLocale: detectedLocaleColumn('source_locale'),
    createdBy: uuid('created_by'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (table) => [
    foreignKey({ name: 'unit_closures_unit_id_fkey', columns: [table.unitId], foreignColumns: [units.id] }).onDelete(
      'restrict',
    ),
    foreignKey({
      name: 'unit_closures_created_by_fkey',
      columns: [table.createdBy],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    unique('unit_closures_unit_period_key').on(table.unitId, table.startsOn, table.endsOn).nullsNotDistinct(),
    check(
      'unit_closures_period_check',
      sql.raw(`ends_on >= starts_on and ends_on - starts_on < ${MAX_CLOSURE_DAYS}`),
    ),
    check('unit_closures_kind_check', isOneOf('kind', closureKinds)),
    check(
      'unit_closures_reason_check',
      sql.raw(`char_length(reason) between 1 and ${MAX_CLOSURE_REASON} and reason ~ '\\S'`),
    ),
    sourceLocaleCheck('unit_closures'),
  ],
);
