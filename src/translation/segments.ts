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
