import type { TranslationOrigin } from '../../database/schema/content-translations.js';
import type { Locale } from '../../lib/locale.js';
import { extendGlossary, type Glossary, type GlossaryEntry } from '../../translation/index.js';
import type { CatalogEntity } from '../catalog/catalog.messages.js';
import { contentHash } from '../content-translations/content-translations.texts.js';
import { analyteNames } from '../exam-results/exam-results.glossary.js';

export interface CatalogName {
  entity: CatalogEntity;
  id: string;
  name: string;
  sourceLocale: Locale;
}

export interface CatalogNameTranslation {
  entity: string;
  id: string;
  locale: Locale;
  text: string;
  origin: TranslationOrigin;
  sourceHash: string;
}

export interface CatalogSnapshot {
  names: readonly CatalogName[];
  translations: readonly CatalogNameTranslation[];
}

const termOf = (text: string) => text.trim().replace(/\s+/gu, ' ');

function entryOf(pt: string, en: string): GlossaryEntry | null {
  const ptTerm = termOf(pt);
  const enTerm = termOf(en);
  return ptTerm && enTerm ? { pt: [ptTerm], en: [enTerm] } : null;
}

const translationKey = (entity: string, id: string, locale: Locale) => `${entity}:${id}:${locale}`;

export function catalogEntries({ names, translations }: CatalogSnapshot): GlossaryEntry[] {
  const reviewed = new Map(
    translations
      .filter((row) => row.origin === 'human')
      .map((row) => [translationKey(row.entity, row.id, row.locale), row] as const),
  );
  return names.flatMap(({ entity, id, name, sourceLocale }) => {
    const target: Locale = sourceLocale === 'pt' ? 'en' : 'pt';
    const translation = reviewed.get(translationKey(entity, id, target));
    if (!translation || translation.sourceHash !== contentHash(name)) return [];
    const entry = sourceLocale === 'pt' ? entryOf(name, translation.text) : entryOf(translation.text, name);
    return entry ? [entry] : [];
  });
}

export function generatedGlossary(catalog: CatalogSnapshot): Glossary {
  return extendGlossary([...analyteNames, ...catalogEntries(catalog)]);
}
