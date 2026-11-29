import { z } from 'zod';
import { currentLocale } from './locale-context.js';
import type { Locale } from './locale.js';

const errorMaps: Record<Locale, z.core.$ZodErrorMap> = {
  pt: z.locales.pt().localeError,
  en: z.locales.en().localeError,
};

z.config({ localeError: (issue) => errorMaps[currentLocale()](issue) });
