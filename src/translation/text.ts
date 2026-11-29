const MARKS = /\p{M}/gu;
const WORD = /\p{L}[\p{L}\p{M}'’-]*/gu;

export function foldChar(char: string): string {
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

export function capitalizeLike(original: string, value: string): string {
  return startsUppercase(original) ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export const WORD_START = '(?<![\\p{L}\\p{N}])';
export const WORD_END = '(?![\\p{L}\\p{N}])';
