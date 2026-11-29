import { currentLocale } from './locale-context.js';
import type { Locale } from './locale.js';

export type Localized<T> = Readonly<Record<Locale, T>>;

export type Message = Localized<string>;

export function translate<T = string>(message: Localized<T>, locale: Locale = currentLocale()): T {
  return message[locale];
}

export function localized(message: Message): { error: () => string } {
  return { error: () => translate(message) };
}

export function translator(locale: Locale): (message: Message) => string {
  return (message) => translate(message, locale);
}
