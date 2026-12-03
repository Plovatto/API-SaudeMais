export interface Sentence {
  text: string;
  trailing: string;
}

const ABBREVIATIONS = new Set([
  'dr',
  'dra',
  'drs',
  'sr',
  'sra',
  'srs',
  'mr',
  'mrs',
  'ms',
  'prof',
  'profa',
  'etc',
  'ex',
  'obs',
  'av',
  'tel',
  'aprox',
  'nº',
  'no',
  'vs',
  'e.g',
  'i.e',
]);

const BOUNDARY = /[.!?…]{1,10}["')\]]{0,3}(?=\s)|\n/gu;
const ABBREVIATION_WINDOW = 40;

function endsWithAbbreviation(before: string): boolean {
  const token = /(?<![\p{L}.º])([\p{L}.º]{1,30})\.$/u.exec(before.slice(-ABBREVIATION_WINDOW))?.[1]?.toLowerCase();
  if (!token) return false;
  return ABBREVIATIONS.has(token) || /^\p{L}$/u.test(token);
}

export function splitSentences(text: string): Sentence[] {
  const sentences: Sentence[] = [];
  let start = 0;
  for (const match of text.matchAll(BOUNDARY)) {
    if (match.index < start) continue;
    const end = match.index + match[0].length;
    if (match[0] !== '\n' && endsWithAbbreviation(text.slice(start, end))) continue;
    const whitespace = /^\s*/u.exec(text.slice(end))?.[0] ?? '';
    const piece = match[0] === '\n' ? text.slice(start, match.index) : text.slice(start, end);
    const trailing = match[0] === '\n' ? `\n${whitespace}` : whitespace;
    if (piece.trim().length > 0 || sentences.length === 0) sentences.push({ text: piece, trailing });
    else {
      const last = sentences.at(-1);
      if (last) last.trailing += piece + trailing;
    }
    start = end + whitespace.length;
  }
  if (start < text.length || sentences.length === 0) sentences.push({ text: text.slice(start), trailing: '' });
  return sentences;
}

export function joinSentences(sentences: readonly Sentence[]): string {
  return sentences.map((sentence) => sentence.text + sentence.trailing).join('');
}

function paragraphs(text: string): string[] {
  const parts = text.split(/(\n[^\S\n]*\n\s*)/u);
  const result: string[] = [];
  for (let index = 0; index < parts.length; index += 2) result.push((parts[index] ?? '') + (parts[index + 1] ?? ''));
  return result.filter(Boolean);
}

const sentencesOf = (text: string) => splitSentences(text).map((sentence) => sentence.text + sentence.trailing);

const wordsOf = (text: string) => text.split(/(?<=\s)(?=\S)/u);

const LEVELS = [paragraphs, sentencesOf, wordsOf];

function slices(text: string, size: number): string[] {
  const result: string[] = [];
  for (let start = 0; start < text.length; start += size) result.push(text.slice(start, start + size));
  return result;
}

function pack(parts: readonly string[], fits: (text: string) => boolean): string[] {
  const result: string[] = [];
  let current = '';
  for (const part of parts) {
    if (current && !fits(current + part)) {
      result.push(current);
      current = '';
    }
    current += part;
  }
  if (current) result.push(current);
  return result;
}

export interface DocumentLimits {
  maxLength: number;
  maxSentences: number;
}

export function splitDocument(text: string, limits: DocumentLimits, level = 0): string[] {
  const fits = (candidate: string) =>
    candidate.length <= limits.maxLength && splitSentences(candidate).length <= limits.maxSentences;
  if (fits(text)) return [text];
  const split = LEVELS[level];
  if (!split) return slices(text, limits.maxLength);
  const parts = split(text).flatMap((part) => (fits(part) ? [part] : splitDocument(part, limits, level + 1)));
  return pack(parts, fits);
}
