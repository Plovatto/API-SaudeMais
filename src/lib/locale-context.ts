import { AsyncLocalStorage } from 'node:async_hooks';
import { DEFAULT_LOCALE, type Locale } from './locale.js';

const storage = new AsyncLocalStorage<Locale>();

export function runWithLocale<T>(locale: Locale, run: () => T): T {
  return storage.run(locale, run);
}

export function currentLocale(): Locale {
  return storage.getStore() ?? DEFAULT_LOCALE;
}
