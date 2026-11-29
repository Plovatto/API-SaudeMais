import type { TranslationLanguage } from '../languages.js';
import { fold, words } from '../text.js';
import { englishWords } from './en.js';
import { spanishWords } from './es.js';
import { portugueseWords } from './pt.js';

export type LanguageScores = Record<TranslationLanguage, number>;

interface WordList {
  exact: Set<string>;
  folded: Set<string>;
}

function wordList(source: string): WordList {
  const exact = new Set(source.split(/\s+/).filter(Boolean).map((word) => word.toLowerCase()));
  return { exact, folded: new Set([...exact].map(fold)) };
}

const lists: Record<TranslationLanguage, WordList> = {
  pt: wordList(portugueseWords),
  en: wordList(englishWords),
  es: wordList(spanishWords),
};

const spellingHints: Record<TranslationLanguage, RegExp> = {
  pt: /ção|ções|ões|ão|ãe|[ãõç]|nh|lh/u,
  es: /ción|ciones|[ñ]|dad$|ll/u,
  en: /tion$|tions$|ness$|ing$|ly$|th|w|sh/u,
};

const HINT_WEIGHT = 0.5;

export function emptyScores(): LanguageScores {
  return { pt: 0, en: 0, es: 0 };
}

export function isKnownWord(word: string): boolean {
  const lower = word.toLowerCase();
  const folded = fold(lower);
  return Object.values(lists).some((list) => list.exact.has(lower) || list.folded.has(folded));
}

function lookup(lower: string, candidates: readonly TranslationLanguage[]): TranslationLanguage[] {
  const exact = candidates.filter((language) => lists[language].exact.has(lower));
  if (exact.length > 0) return exact;
  const folded = fold(lower);
  return candidates.filter((language) => lists[language].folded.has(folded));
}

function matchingLanguages(word: string, candidates: readonly TranslationLanguage[]): TranslationLanguage[] {
  const lower = word.toLowerCase();
  const found = lookup(lower, candidates);
  if (found.length > 0 || !/[^s]s$/u.test(lower)) return found;
  return lookup(lower.slice(0, -1), candidates);
}

const GREETINGS = new Set(['olá', 'ola', 'oi', 'hola', 'hello', 'hi', 'hey', 'tchau', 'bye', 'adiós', 'chau']);
const GREETING_WEIGHT = 0.25;

const bigrams: Record<TranslationLanguage, Set<string>> = {
  en: new Set(
    `personal reasons|thank you|i need|i have|i am|i will|i can|i can't|i don't|can i|do i|i would|my appointment|
    the clinic|the doctor|my doctor|for the|of the|in the|on the|at the|to the|is not|will be|please let|let me|
    i feel|i'm not|feel better|running late|on my|with my|see you|work trip|family emergency`
      .split('|')
      .map((pair) => pair.trim()),
  ),
  pt: new Set(['não vou', 'não posso', 'estou com', 'tenho que', 'preciso de', 'por favor', 'muito obrigado']),
  es: new Set(['no puedo', 'tengo que', 'necesito una', 'por favor', 'muchas gracias', 'estoy con']),
};
const BIGRAM_WEIGHT = 1;

export function lexiconScores(text: string, candidates: readonly TranslationLanguage[]): LanguageScores {
  const scores = emptyScores();
  const found = words(text);
  for (const word of found) {
    const matches = matchingLanguages(word, candidates);
    if (matches.length > 0) {
      const weight = GREETINGS.has(word.toLowerCase()) ? GREETING_WEIGHT : 1;
      for (const language of matches) scores[language] += weight / matches.length ** 2;
      continue;
    }
    const lower = word.toLowerCase();
    const hinted = candidates.filter((language) => spellingHints[language].test(lower));
    for (const language of hinted) scores[language] += HINT_WEIGHT / hinted.length;
  }
  const lowered = found.map((word) => word.toLowerCase());
  for (let index = 1; index < lowered.length; index += 1) {
    const pair = `${lowered[index - 1]} ${lowered[index]}`;
    for (const language of candidates) if (bigrams[language].has(pair)) scores[language] += BIGRAM_WEIGHT;
  }
  if (/[¿¡]/u.test(text) && candidates.includes('es')) scores.es += 1;
  return scores;
}
