import { check, text } from 'drizzle-orm/pg-core';
import { isOneOf } from './columns.js';

export const locales = ['pt', 'en'] as const;
export type Locale = (typeof locales)[number];

export const DEFAULT_LOCALE: Locale = 'pt';

export const sourceLocaleColumn = () => text('source_locale', { enum: locales }).notNull().default(DEFAULT_LOCALE);

export const sourceLocaleCheck = (table: string) => check(`${table}_source_locale_check`, isOneOf('source_locale', locales));
