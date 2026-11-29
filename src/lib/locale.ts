import { DEFAULT_LOCALE, locales, type Locale } from '../database/schema/locales.js';

export { DEFAULT_LOCALE, locales, type Locale };

export const CONTENT_LANGUAGE: Record<Locale, string> = { pt: 'pt-BR', en: 'en' };

const MAX_RANGES = 32;
const WEIGHT = /^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/;

interface LanguageRange {
  primary: string;
  weight: number;
}

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (locales as readonly string[]).includes(value);
}

function parseRange(range: string): LanguageRange | null {
  const [tag = '', ...params] = range.split(';').map((part) => part.trim());
  const primary = tag.toLowerCase().split('-')[0] ?? '';
  if (!primary) return null;
  const q = params.find((param) => param.toLowerCase().startsWith('q='));
  if (q === undefined) return { primary, weight: 1 };
  const value = q.slice(2).trim();
  return WEIGHT.test(value) ? { primary, weight: Number(value) } : null;
}

interface Weighed {
  locale: Locale;
  weight: number | undefined;
  position: number;
}

function weigh(locale: Locale, ranges: LanguageRange[]): Weighed {
  const own = ranges.filter(({ primary }) => primary === locale);
  const matching = own.length > 0 ? own : ranges.filter(({ primary }) => primary === '*');
  const first = matching[0];
  return {
    locale,
    weight: first && Math.max(...matching.map(({ weight }) => weight)),
    position: first ? ranges.indexOf(first) : ranges.length,
  };
}

function preferred(a: Weighed, b: Weighed | null): boolean {
  if (a.weight === undefined || a.weight === 0) return false;
  if (!b || b.weight === undefined) return true;
  return a.weight > b.weight || (a.weight === b.weight && a.position < b.position);
}

export function negotiateLocale(header: string | undefined): Locale {
  if (!header) return DEFAULT_LOCALE;
  const ranges = header
    .split(',', MAX_RANGES)
    .map(parseRange)
    .filter((range) => range !== null);
  const weighed = locales.map((locale) => weigh(locale, ranges));
  let best: Weighed | null = null;
  for (const candidate of weighed) {
    if (preferred(candidate, best)) best = candidate;
  }
  if (best) return best.locale;
  const refused = (locale: Locale) => weighed.some((entry) => entry.locale === locale && entry.weight === 0);
  if (!refused(DEFAULT_LOCALE)) return DEFAULT_LOCALE;
  return locales.find((locale) => !refused(locale)) ?? DEFAULT_LOCALE;
}
