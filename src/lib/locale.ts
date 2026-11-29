import { DEFAULT_LOCALE, locales, type Locale } from '../database/schema/locales.js';

export { DEFAULT_LOCALE, locales, type Locale };

export const CONTENT_LANGUAGE: Record<Locale, string> = { pt: 'pt-BR', en: 'en' };

const MAX_HEADER_LENGTH = 256;
const WEIGHT = /^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/;

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (locales as readonly string[]).includes(value);
}

function parseRange(range: string): { locale: Locale; weight: number } | null {
  const [tag = '', ...params] = range.split(';').map((part) => part.trim());
  const primary = tag.toLowerCase().split('-')[0];
  if (!isLocale(primary)) return null;
  const q = params.find((param) => param.toLowerCase().startsWith('q='));
  if (q === undefined) return { locale: primary, weight: 1 };
  const value = q.slice(2).trim();
  if (!WEIGHT.test(value)) return null;
  const weight = Number(value);
  return weight > 0 ? { locale: primary, weight } : null;
}

export function negotiateLocale(header: string | undefined): Locale {
  if (!header || header.length > MAX_HEADER_LENGTH) return DEFAULT_LOCALE;
  let best: { locale: Locale; weight: number } | null = null;
  for (const range of header.split(',')) {
    const candidate = parseRange(range);
    if (candidate && (!best || candidate.weight > best.weight)) best = candidate;
  }
  return best?.locale ?? DEFAULT_LOCALE;
}
