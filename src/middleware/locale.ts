import type { Request, RequestHandler } from 'express';
import { runWithLocale } from '../lib/locale-context.js';
import { CONTENT_LANGUAGE, DEFAULT_LOCALE, negotiateLocale, type Locale } from '../lib/locale.js';

const requestLocales = new WeakMap<Request, Locale>();

export const resolveLocale: RequestHandler = (req, res, next) => {
  const locale = negotiateLocale(req.get('accept-language'));
  requestLocales.set(req, locale);
  res.vary('Accept-Language');
  res.set('Content-Language', CONTENT_LANGUAGE[locale]);
  runWithLocale(locale, next);
};

export function localeOf(req: Request): Locale {
  return requestLocales.get(req) ?? DEFAULT_LOCALE;
}
