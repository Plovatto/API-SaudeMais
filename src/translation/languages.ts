export const translationLanguages = ['pt', 'en', 'es'] as const;
export type TranslationLanguage = (typeof translationLanguages)[number];

export function isTranslationLanguage(value: unknown): value is TranslationLanguage {
  return typeof value === 'string' && (translationLanguages as readonly string[]).includes(value);
}
