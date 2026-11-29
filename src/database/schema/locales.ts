import { check, text } from 'drizzle-orm/pg-core';
import { isOneOf } from './columns.js';

export const locales = ['pt', 'en'] as const;
export type Locale = (typeof locales)[number];

export const DEFAULT_LOCALE: Locale = 'pt';

export const sourceLocaleColumn = () => text('source_locale', { enum: locales }).notNull().default(DEFAULT_LOCALE);

export const sourceLocaleCheck = (table: string, column = 'source_locale') =>
  check(`${table}_${column}_check`, isOneOf(column, locales));

export const detectedLocaleColumn = (name: string) => text(name, { enum: locales });
