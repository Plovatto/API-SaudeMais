import type { TranslationLanguage } from '../languages.js';

export type GlossaryEntry = Record<TranslationLanguage, readonly [string, ...string[]]>;
