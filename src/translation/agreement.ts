import type { TranslationLanguage } from './languages.js';
import { capitalizeLike } from './text.js';

type Gender = 'm' | 'f';
type Forms = readonly [string, string, string, string];

interface Inflection {
  gender: Gender;
  plural: boolean;
}

const determiners: Partial<Record<TranslationLanguage, readonly Forms[]>> = {
  pt: [
    ['o', 'a', 'os', 'as'],
    ['um', 'uma', 'uns', 'umas'],
    ['meu', 'minha', 'meus', 'minhas'],
    ['seu', 'sua', 'seus', 'suas'],
    ['teu', 'tua', 'teus', 'tuas'],
    ['nosso', 'nossa', 'nossos', 'nossas'],
    ['este', 'esta', 'estes', 'estas'],
    ['esse', 'essa', 'esses', 'essas'],
    ['aquele', 'aquela', 'aqueles', 'aquelas'],
    ['do', 'da', 'dos', 'das'],
    ['no', 'na', 'nos', 'nas'],
    ['ao', 'à', 'aos', 'às'],
    ['pelo', 'pela', 'pelos', 'pelas'],
    ['num', 'numa', 'nuns', 'numas'],
  ],
  es: [
    ['el', 'la', 'los', 'las'],
    ['un', 'una', 'unos', 'unas'],
    ['este', 'esta', 'estos', 'estas'],
    ['ese', 'esa', 'esos', 'esas'],
    ['nuestro', 'nuestra', 'nuestros', 'nuestras'],
    ['del', 'de la', 'de los', 'de las'],
    ['al', 'a la', 'a los', 'a las'],
  ],
};

export const AMBIGUOUS_ARTICLES = new Set(['a', 'as']);

const feminine: Partial<Record<TranslationLanguage, { endings: RegExp; words: Set<string>; masculine: Set<string> }>> = {
  pt: {
    endings: /(?:a|ção|são|dade|gem|ise|ite|ose|ura|ência|ância|eza|ez)$/u,
    words: new Set(['dor', 'febre', 'tosse', 'pele', 'mão', 'cor', 'vez', 'fome', 'sede', 'urticária']),
    masculine: new Set(['dia', 'mapa', 'problema', 'sistema', 'sintoma', 'clima', 'tema', 'programa', 'edema', 'trauma']),
  },
  es: {
    endings: /(?:a|ción|sión|dad|tad|tud|umbre|itis)$/u,
    words: new Set(['fiebre', 'tos', 'piel', 'mano', 'sangre', 'gripe', 'nariz', 'leche', 'vez']),
    masculine: new Set(['día', 'mapa', 'problema', 'sistema', 'síntoma', 'clima', 'tema', 'programa', 'edema', 'trauma']),
  },
};

const GREEK_MASCULINE = /(?:grama|oma|ema)$/u;

export function inflectionOf(term: string, language: TranslationLanguage): Inflection | null {
  const rules = feminine[language];
  const head = term.toLowerCase().split(/\s+/u)[0] ?? '';
  if (!rules || !head) return null;
  const plural = /[^s]s$/u.test(head) && !/(?:ês|ás|ís|us|is)$/u.test(head);
  const singular = plural ? head.replace(/e?s$/u, '') : head;
  const candidates = plural ? [singular, head.slice(0, -1)] : [head];
  const isFeminine = candidates.some(
    (word) =>
      rules.words.has(word) ||
      (!rules.masculine.has(word) && !GREEK_MASCULINE.test(word) && rules.endings.test(word)),
  );
  return { gender: isFeminine ? 'f' : 'm', plural };
}

function formIndex({ gender, plural }: Inflection): number {
  return (gender === 'f' ? 1 : 0) + (plural ? 2 : 0);
}

function sentenceStart(before: string): boolean {
  return /(?:^|[.!?:;\n]\s*)$/u.test(before);
}

export function agreeBefore(text: string, position: number, term: string, language: TranslationLanguage): string {
  const groups = determiners[language];
  const inflection = inflectionOf(term, language);
  if (!groups || !inflection) return text;
  const before = text.slice(0, position);
  const candidates = groups
    .flatMap((forms) => forms.map((form) => ({ form, forms })))
    .sort((a, b) => b.form.length - a.form.length);
  for (const { form, forms } of candidates) {
    const pattern = new RegExp(`(^|[^\\p{L}])(${form.replace(' ', '\\s+')})(\\s+)$`, 'iu');
    const match = pattern.exec(before);
    if (!match) continue;
    const word = match[2] ?? '';
    const start = match.index + (match[1] ?? '').length;
    if (AMBIGUOUS_ARTICLES.has(word.toLowerCase()) && !sentenceStart(before.slice(0, start))) return text;
    const replacement = capitalizeLike(word, forms[formIndex(inflection)] ?? word);
    return before.slice(0, start) + replacement + (match[3] ?? '') + text.slice(position);
  }
  return text;
}
