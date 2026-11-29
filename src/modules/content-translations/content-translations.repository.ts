import { and, eq, exists, inArray, or, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import type { Database } from '../../database/pg-client.js';
import {
  contentTranslations,
  translatableFields,
  type TranslatableEntity,
  type TranslatableField,
} from '../../database/schema/content-translations.js';
import type { Locale } from '../../lib/locale.js';
import { unaccentMatch } from '../../lib/search.js';
import {
  contentHash,
  describeTranslations,
  localize,
  type LocaleTexts,
  type SourceTexts,
  type StoredTranslation,
  type TranslationDetails,
} from './content-translations.texts.js';

type Reader = Pick<Database, 'select'>;

const ct = contentTranslations;

function dbField<E extends TranslatableEntity>(entity: E, field: TranslatableField<E>): string {
  return (translatableFields[entity] as Record<string, string>)[field] ?? field;
}

function apiFields<E extends TranslatableEntity>(entity: E): Map<string, TranslatableField<E>> {
  return new Map(
    Object.entries(translatableFields[entity] as Record<string, string>).map(([api, db]) => [
      db,
      api as TranslatableField<E>,
    ]),
  );
}

interface LocalizedColumn<E extends TranslatableEntity> {
  entity: E;
  field: TranslatableField<E>;
  id: AnyPgColumn;
  source: AnyPgColumn;
  sourceLocale: AnyPgColumn;
}

export type ReaderLocale = Locale | SQL<Locale>;

function readable(source: AnyPgColumn): SQL {
  return sql`(${ct.origin} = 'human' or ${ct.sourceHash} = encode(sha256(convert_to(${source}::text, 'UTF8')), 'hex'))`;
}

export function localizedText<E extends TranslatableEntity>(
  { entity, field, id, source, sourceLocale }: LocalizedColumn<E>,
  locale: ReaderLocale,
): SQL<string> {
  return sql<string>`coalesce((select ${ct.text} from ${ct} where ${ct.entityType} = ${entity} and ${ct.entityId} = ${id} and ${ct.field} = ${dbField(entity, field)} and ${ct.locale} = ${locale} and ${readable(source)} and ${sourceLocale} <> ${locale} and ${source} is not null), ${source}::text)`;
}

export function localizedOrder<E extends TranslatableEntity>(
  column: LocalizedColumn<E>,
  locale: ReaderLocale,
): SQL {
  return sql`lower(${localizedText(column, locale)})`;
}

export function matchesTranslatedText<E extends TranslatableEntity>(
  db: Reader,
  { entity, field, id, source }: Omit<LocalizedColumn<E>, 'sourceLocale'>,
  search: string,
): SQL | undefined {
  const translated = db
    .select({ entityId: ct.entityId })
    .from(ct)
    .where(
      and(
        eq(ct.entityType, entity),
        eq(ct.entityId, id),
        eq(ct.field, dbField(entity, field)),
        readable(source),
        unaccentMatch(ct.text, search),
      ),
    );
  return or(unaccentMatch(sql`${source}::text`, search), exists(translated));
}

export async function storedTranslations<E extends TranslatableEntity>(
  db: Reader,
  entity: E,
  ids: readonly string[],
  locale?: Locale,
): Promise<StoredTranslation<TranslatableField<E>>[]> {
  if (ids.length === 0) return [];
  const rows = await db
    .select({
      entityId: ct.entityId,
      field: ct.field,
      locale: ct.locale,
      text: ct.text,
      origin: ct.origin,
      sourceHash: ct.sourceHash,
    })
    .from(ct)
    .where(and(eq(ct.entityType, entity), inArray(ct.entityId, [...ids]), locale ? eq(ct.locale, locale) : undefined));
  const fields = apiFields(entity);
  return rows.flatMap(({ field, ...row }) => {
    const api = fields.get(field);
    return api ? [{ ...row, field: api }] : [];
  });
}

interface SaveTranslations<E extends TranslatableEntity> {
  entity: E;
  id: string;
  sourceLocale: Locale;
  source: SourceTexts<TranslatableField<E>>;
  previous?: SourceTexts<TranslatableField<E>> | undefined;
  texts: LocaleTexts<TranslatableField<E>>;
  keepHuman?: boolean;
}

export async function saveTranslations<E extends TranslatableEntity>(
  tx: Pick<Database, 'insert' | 'delete'>,
  { entity, id, sourceLocale, source, previous, texts, keepHuman = false }: SaveTranslations<E>,
): Promise<void> {
  const entityRows = and(eq(ct.entityType, entity), eq(ct.entityId, id));
  const fields = Object.keys(source) as TranslatableField<E>[];
  const cleared = fields.filter((field) => source[field] === null).map((field) => dbField(entity, field));
  if (cleared.length > 0) await tx.delete(ct).where(and(entityRows, inArray(ct.field, cleared)));
  const changed = previous
    ? fields.filter((field) => previous[field] !== source[field]).map((field) => dbField(entity, field))
    : [];
  if (changed.length > 0) {
    await tx.delete(ct).where(and(entityRows, inArray(ct.field, changed), eq(ct.origin, 'machine')));
  }
  for (const [locale, values] of Object.entries(texts) as [Locale, LocaleTexts<TranslatableField<E>>[Locale]][]) {
    if (locale === sourceLocale || !values) continue;
    for (const [field, text] of Object.entries(values) as [TranslatableField<E>, string | null | undefined][]) {
      const original = source[field];
      if (text === undefined || original === null || original === undefined) continue;
      const key = and(entityRows, eq(ct.field, dbField(entity, field)), eq(ct.locale, locale));
      if (text === null || text.trim() === '') {
        await tx.delete(ct).where(key);
        continue;
      }
      const set = { text, origin: 'human' as const, sourceLocale, sourceHash: contentHash(original), glossaryHash: null };
      await tx
        .insert(ct)
        .values({ entityType: entity, entityId: id, field: dbField(entity, field), locale, ...set })
        .onConflictDoUpdate({
          target: [ct.entityType, ct.entityId, ct.field, ct.locale],
          set,
          ...(keepHuman && { setWhere: eq(ct.origin, 'machine') }),
        });
    }
  }
}

type TranslatableRow<E extends TranslatableEntity> = { id: string; sourceLocale: Locale } & Record<
  TranslatableField<E>,
  string | null
>;

export async function localizeRows<E extends TranslatableEntity, Row extends TranslatableRow<E>>(
  db: Reader,
  entity: E,
  rows: readonly Row[],
  locale: Locale,
): Promise<Omit<Row, 'sourceLocale'>[]> {
  const pending = rows.filter((row) => row.sourceLocale !== locale).map((row) => row.id);
  const stored = await storedTranslations(db, entity, pending, locale);
  return rows.map((row) => localize(entity, row, stored, locale));
}

export async function withTranslationDetails<E extends TranslatableEntity, Row extends TranslatableRow<E>>(
  db: Reader,
  entity: E,
  rows: readonly Row[],
  locale: Locale,
): Promise<(Omit<Row, 'sourceLocale'> & TranslationDetails<TranslatableField<E>>)[]> {
  const stored = await storedTranslations(
    db,
    entity,
    rows.map((row) => row.id),
  );
  return rows.map((row) => ({ ...localize(entity, row, stored, locale), ...describeTranslations(entity, row, stored) }));
}
