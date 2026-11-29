import { sql, type SQL } from 'drizzle-orm';
import type { Database } from '../../database/pg-client.js';
import { examTypes, specialties, units } from '../../database/schema/catalog.js';
import {
  localizedOrder,
  localizedText,
  matchesTranslatedText,
  type ReaderLocale,
} from '../content-translations/content-translations.repository.js';
import type { CatalogEntity } from './catalog.messages.js';

const names = {
  specialty: {
    entity: 'specialty',
    field: 'name',
    id: specialties.id,
    source: specialties.name,
    sourceLocale: specialties.sourceLocale,
  },
  unit: { entity: 'unit', field: 'name', id: units.id, source: units.name, sourceLocale: units.sourceLocale },
  exam_type: {
    entity: 'exam_type',
    field: 'name',
    id: examTypes.id,
    source: examTypes.name,
    sourceLocale: examTypes.sourceLocale,
  },
} as const;

export const catalogName = (entity: CatalogEntity, locale: ReaderLocale): SQL<string> =>
  localizedText(names[entity], locale);

export const catalogNameOrder = (entity: CatalogEntity, locale: ReaderLocale): SQL =>
  localizedOrder(names[entity], locale);

export const catalogNameSearch = (db: Pick<Database, 'select'>, entity: CatalogEntity, search: string | undefined) =>
  search ? matchesTranslatedText(db, names[entity], search) : undefined;

export const examPreparation = (locale: ReaderLocale) =>
  sql<string | null>`${localizedText(
    {
      entity: 'exam_type',
      field: 'preparationNotes',
      id: examTypes.id,
      source: examTypes.preparationNotes,
      sourceLocale: examTypes.sourceLocale,
    },
    locale,
  )}`;

export const readerExamTypeColumns = (locale: ReaderLocale) => ({
  id: examTypes.id,
  name: catalogName('exam_type', locale),
  kind: examTypes.kind,
});
