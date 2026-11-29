import { currentLocale } from './locale-context.js';
import type { Locale } from './locale.js';

export type Message = Readonly<Record<Locale, string>>;

export function translate(message: Message, locale: Locale = currentLocale()): string {
  return message[locale];
}

export function localized(message: Message): { error: () => string } {
  return { error: () => translate(message) };
}
