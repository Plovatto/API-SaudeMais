import { createHash } from 'node:crypto';
import {
  translatableFields,
  type TranslatableEntity,
  type TranslatableField,
  type TranslationOrigin,
} from '../../database/schema/content-translations.js';
import { invalidData } from '../../lib/app-error.js';
import type { Locale } from '../../lib/locale.js';
import { emptyOriginal, requiredSourceText } from './content-translations.messages.js';

export type SourceTexts<F extends string> = Record<F, string | null>;
export type FieldTexts<F extends string> = Partial<Record<F, string | null | undefined>>;
export type LocaleTexts<F extends string> = Partial<Record<Locale, FieldTexts<F> | undefined>>;

export interface StoredTranslation<F extends string> {
  entityId: string;
  field: F;
  locale: Locale;
  text: string;
  origin: TranslationOrigin;
  sourceHash: string;
}

export interface StaleTranslation<F extends string> {
  locale: Locale;
  field: F;
}

export interface TranslationDetails<F extends string> {
  sourceLocale: Locale;
  translations: Partial<Record<Locale, Partial<Record<F, string>>>>;
  staleTranslations: StaleTranslation<F>[];
}

interface SourceRow {
  id: string;
  sourceLocale: Locale;
}

const nullableFields: Partial<Record<TranslatableEntity, readonly string[]>> = { exam_type: ['preparationNotes'] };

export function contentHash(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export function fieldsOf<E extends TranslatableEntity>(entity: E): TranslatableField<E>[] {
  return Object.keys(translatableFields[entity]) as TranslatableField<E>[];
}

export function sourceTexts<E extends TranslatableEntity>(
  entity: E,
  row: Record<TranslatableField<E>, string | null>,
): SourceTexts<TranslatableField<E>> {
  return Object.fromEntries(fieldsOf(entity).map((field) => [field, row[field]])) as SourceTexts<TranslatableField<E>>;
}

export function textsByLocale<F extends string>(
  locale: Locale,
  fields: Partial<Record<F, string | null | undefined>>,
  translations: LocaleTexts<F> | undefined,
): LocaleTexts<F> {
  const own = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as FieldTexts<F>;
  return { ...translations, [locale]: own };
}

export function hasTexts<F extends string>(texts: LocaleTexts<F>): boolean {
  return Object.values(texts).some((fields) => Object.values(fields ?? {}).some((value) => value !== undefined));
}

export function rejectUntranslatable<E extends TranslatableEntity>(
  source: SourceTexts<TranslatableField<E>>,
  others: LocaleTexts<TranslatableField<E>>,
): void {
  const invalid = Object.entries(others).flatMap(([locale, fields]) =>
    Object.entries(fields ?? {})
      .filter(([field, text]) => typeof text === 'string' && source[field as TranslatableField<E>] === null)
      .map(([field]) => `translations.${locale}.${field}`),
  );
  if (invalid.length > 0) throw invalidData(Object.fromEntries(invalid.map((path) => [path, emptyOriginal])));
}

export function splitTexts<E extends TranslatableEntity>(
  entity: E,
  sourceLocale: Locale,
  texts: LocaleTexts<TranslatableField<E>>,
): { source: FieldTexts<TranslatableField<E>>; others: LocaleTexts<TranslatableField<E>> } {
  const source: FieldTexts<TranslatableField<E>> = texts[sourceLocale] ?? {};
  const others: LocaleTexts<TranslatableField<E>> = Object.fromEntries(
    Object.entries(texts).filter(([locale]) => locale !== sourceLocale),
  );
  const nullable: readonly string[] = nullableFields[entity] ?? [];
  const missing = fieldsOf(entity).filter((field) => source[field] === null && !nullable.includes(field));
  if (missing.length > 0) {
    throw invalidData(
      Object.fromEntries(missing.map((field) => [`translations.${sourceLocale}.${field}`, requiredSourceText])),
    );
  }
  return { source, others };
}

export function localize<E extends TranslatableEntity, Row extends SourceRow & Record<TranslatableField<E>, string | null>>(
  entity: E,
  row: Row,
  stored: readonly StoredTranslation<TranslatableField<E>>[],
  locale: Locale,
): Omit<Row, 'sourceLocale'> {
  const { sourceLocale, ...rest } = row;
  if (sourceLocale === locale) return rest;
  const texts = Object.fromEntries(
    fieldsOf(entity).flatMap((field) => {
      const original = row[field];
      const translation = stored.find(
        (item) =>
          item.entityId === row.id &&
          item.field === field &&
          item.locale === locale &&
          (item.origin === 'human' || (original !== null && item.sourceHash === contentHash(original))),
      );
      return translation && original !== null ? [[field, translation.text]] : [];
    }),
  );
  return { ...rest, ...texts };
}

export function describeTranslations<E extends TranslatableEntity>(
  entity: E,
  row: SourceRow & Record<TranslatableField<E>, string | null>,
  stored: readonly StoredTranslation<TranslatableField<E>>[],
): TranslationDetails<TranslatableField<E>> {
  const details: TranslationDetails<TranslatableField<E>> = {
    sourceLocale: row.sourceLocale,
    translations: { [row.sourceLocale]: {} },
    staleTranslations: [],
  };
  for (const field of fieldsOf(entity)) {
    const original = row[field];
    if (original === null) continue;
    (details.translations[row.sourceLocale] ??= {})[field] = original;
    for (const item of stored) {
      if (item.origin !== 'human' || item.entityId !== row.id || item.field !== field || item.locale === row.sourceLocale) {
        continue;
      }
      (details.translations[item.locale] ??= {})[field] = item.text;
      if (item.sourceHash !== contentHash(original)) details.staleTranslations.push({ locale: item.locale, field });
    }
  }
  return details;
}
