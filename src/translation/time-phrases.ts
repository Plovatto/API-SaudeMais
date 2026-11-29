import type { TranslationLanguage } from './languages.js';
import type { Replacement } from './masking.js';
import { TIME } from './protection.js';
import { capitalizeLike, WORD_START } from './text.js';

const prepositions: Record<TranslationLanguage, { source: string; target: string }> = {
  pt: { source: 'às|as', target: 'às' },
  en: { source: 'at', target: 'at' },
  es: { source: 'a las|a la', target: 'a las' },
};

const patterns = new Map<TranslationLanguage, RegExp>();

function patternFor(language: TranslationLanguage): RegExp {
  const cached = patterns.get(language);
  if (cached) return cached;
  const pattern = new RegExp(`${WORD_START}(${prepositions[language].source})\\s+(${TIME})`, 'giu');
  patterns.set(language, pattern);
  return pattern;
}

export function timePhrases(text: string, source: TranslationLanguage, target: TranslationLanguage): Replacement[] {
  return [...text.matchAll(patternFor(source))].map((match) => {
    const preposition = match[1] ?? '';
    const time = match[2] ?? '';
    return {
      start: match.index,
      end: match.index + match[0].length,
      value: `${capitalizeLike(preposition, prepositions[target].target)} ${time}`,
    };
  });
}
