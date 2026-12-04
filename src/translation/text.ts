const MARKS = /\p{M}/gu;
const WORD = /\p{L}[\p{L}\p{M}'’-]*/gu;

const ASCII_LIMIT = 0x80;

export function foldChar(char: string): string {
  if (char.charCodeAt(0) < ASCII_LIMIT) return char.toLowerCase();
  return char.normalize('NFD').replace(MARKS, '').toLowerCase().charAt(0) || char;
}

export function fold(text: string): string {
  let folded = '';
  for (let index = 0; index < text.length; index += 1) folded += foldChar(text.charAt(index));
  return folded;
}

export function words(text: string): string[] {
  return (text.match(WORD) ?? []).map((word) => word.replace(/['’-]+$/u, ''));
}

export function letterCount(text: string): number {
  return text.match(/\p{L}/gu)?.length ?? 0;
}

export function startsUppercase(text: string): boolean {
  const first = text.charAt(0);
  return first !== first.toLowerCase();
}

export function isUppercaseWord(text: string): boolean {
  return text.length > 1 && text === text.toUpperCase() && text !== text.toLowerCase();
}

const SHOUTING_RATIO = 0.6;
const SHOUTING_MIN_LETTERS = 12;
const MIN_SHOUTED_WORDS = 2;
const SENTENCE_START = /(^|[.!?…]\s+|\n\s*)(\p{Ll})/gu;
const VALUE_TOKEN = /[@/\d]/u;

export function isShouting(text: string): boolean {
  const prose = text
    .split(/\s+/u)
    .filter((token) => !VALUE_TOKEN.test(token))
    .join(' ');
  const upper = prose.match(/\p{Lu}/gu)?.length ?? 0;
  const lower = prose.match(/\p{Ll}/gu)?.length ?? 0;
  if (upper + lower < SHOUTING_MIN_LETTERS || upper / (upper + lower) <= SHOUTING_RATIO) return false;
  return words(prose).filter(isUppercaseWord).length >= MIN_SHOUTED_WORDS;
}

export function sentenceCase(text: string): string {
  return text
    .replace(WORD, (word) => (word === word.toUpperCase() ? word.toLowerCase() : word))
    .replace(SENTENCE_START, (_, before: string, letter: string) => before + letter.toUpperCase());
}

export function capitalizeLike(original: string, value: string): string {
  return startsUppercase(original) ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export const WORD_START = '(?<![\\p{L}\\p{N}])';
export const WORD_END = '(?![\\p{L}\\p{N}])';
