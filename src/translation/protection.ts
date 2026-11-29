import { brandMedicationNames } from './medications.js';
import { escapeRegExp, isShouting, WORD_END, WORD_START } from './text.js';

export type SpanKind = 'url' | 'email' | 'number' | 'time' | 'code' | 'medication' | 'term';

export interface Span {
  start: number;
  end: number;
  kind: SpanKind;
}

const UNITS = [
  'x10³/µL',
  'x10^3/uL',
  'mg/dL',
  'mg/dl',
  'g/dL',
  'g/dl',
  'mmHg',
  'mmol/L',
  'mEq/L',
  'ng/mL',
  'ng/dL',
  'pg/mL',
  'µg/dL',
  'mcg/dL',
  'mUI/L',
  'mUI/mL',
  'µUI/mL',
  'UI/mL',
  'U/L',
  'UI/L',
  '/mm³',
  'mm³',
  'mg/mL',
  'mg/kg',
  'kg/m²',
  'bpm',
  'mcg',
  'µg',
  'mg',
  'mL',
  'ml',
  'kg',
  'cm',
  'mm',
  'UI',
  'IU',
  '°C',
  'ºC',
  'g',
  'L',
  'm',
  '%',
  '°',
];

const NUMBER = '\\d{1,15}(?:[.,]\\d{1,15}){0,4}';
const UNIT = `(?:${UNITS.map(escapeRegExp).join('|')})`;

export const TIME = `(?<!\\d)\\d{1,2}(?::\\d{2}|h\\d{0,2})(?:\\s?(?:am|pm))?${WORD_END}|(?<!\\d)\\d{1,2}\\s?(?:am|pm)${WORD_END}`;
const TITLE = '(?:dra?|sra?|profa?|mrs?|ms)\\.?\\s+';

const TITLE_START = new RegExp(`^${TITLE}`, 'iu');

export function startsWithTitle(name: string): boolean {
  return TITLE_START.test(name);
}

const patterns: { kind: SpanKind; pattern: RegExp }[] = [
  { kind: 'url', pattern: /(?<![\p{L}\p{N}./])(?:https?:\/\/|www\.)[^\s<>"]{0,2000}[^\s<>".,;:!?)\]]/giu },
  {
    kind: 'email',
    pattern: /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]{1,64}@[\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63}){1,8}/gu,
  },
  { kind: 'number', pattern: /\d{3}\.\d{3}\.\d{3}-\d{2}/gu },
  { kind: 'number', pattern: /(?:\(\d{2}\)\s?)?\d{4,5}-\d{4}(?!\d)/gu },
  { kind: 'number', pattern: /\d{1,2}\/\d{1,2}(?:\/\d{2,4})?(?!\d)|\d{4}-\d{2}-\d{2}(?!\d)/gu },
  { kind: 'time', pattern: new RegExp(TIME, 'giu') },
  {
    kind: 'number',
    pattern: new RegExp(`(?<![\\d.,])${NUMBER}(?:\\/${NUMBER})?\\s?${UNIT}(?![\\p{L}\\p{N}])`, 'gu'),
  },
  { kind: 'number', pattern: /(?<![\d.,])\d{1,15}[.,]\d{1,15}(?:\/\d{1,15}(?:[.,]\d{1,15})?)?(?![.,]?\d)/gu },
  { kind: 'number', pattern: new RegExp(`${WORD_START}(?:mg\\/dL|mmHg|mmol\\/L|ng\\/mL|mUI\\/L|U\\/L)${WORD_END}`, 'gu') },
];

const brandPattern = new RegExp(
  `${WORD_START}(?:${[...brandMedicationNames].sort((a, b) => b.length - a.length).map(escapeRegExp).join('|')})${WORD_END}`,
  'giu',
);

const TOKEN = /[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*/gu;
const UPPER = /\p{Lu}/gu;
const LOWER = /\p{Ll}/gu;

function count(text: string, pattern: RegExp): number {
  return text.match(pattern)?.length ?? 0;
}

export function isCodeToken(token: string, shouting = false): boolean {
  const hasDigit = /\d/u.test(token);
  const hasLetter = /\p{L}/u.test(token);
  if (hasDigit && hasLetter) return /^\p{L}/u.test(token);
  if (shouting || !hasLetter) return false;
  const upper = count(token, UPPER);
  return upper >= 2 && upper >= count(token, LOWER) * 2;
}

function matches(text: string, pattern: RegExp, kind: SpanKind): Span[] {
  return [...text.matchAll(pattern)].map((match) => ({ start: match.index, end: match.index + match[0].length, kind }));
}

function termPattern(terms: readonly string[]): RegExp | null {
  const cleaned = [...new Set(terms.map((term) => term.trim()).filter((term) => term.length > 0))];
  if (cleaned.length === 0) return null;
  const alternatives = cleaned.sort((a, b) => b.length - a.length).map(escapeRegExp);
  return new RegExp(`${WORD_START}(?:${TITLE})?(?:${alternatives.join('|')})${WORD_END}`, 'giu');
}

export function selectSpans<T extends { start: number; end: number }>(spans: readonly T[]): T[] {
  const ordered = [...spans].sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start));
  const selected: T[] = [];
  for (const span of ordered) {
    const previous = selected.at(-1);
    if (!previous || span.start >= previous.end) selected.push(span);
  }
  return selected;
}

export function protectedSpans(text: string, terms: readonly string[] = []): Span[] {
  const shouting = isShouting(text);
  const spans: Span[] = patterns.flatMap(({ kind, pattern }) => matches(text, pattern, kind));
  spans.push(...matches(text, brandPattern, 'medication'));
  const custom = termPattern(terms);
  if (custom) spans.push(...matches(text, custom, 'term'));
  for (const match of text.matchAll(TOKEN)) {
    if (isCodeToken(match[0], shouting)) spans.push({ start: match.index, end: match.index + match[0].length, kind: 'code' });
  }
  return selectSpans(spans.filter((span) => span.end > span.start));
}

export function shoutLike(original: string, translated: string, terms: readonly string[] = []): string {
  let result = translated.toUpperCase();
  for (const { start, end } of protectedSpans(original, terms)) {
    const value = original.slice(start, end);
    if (value === value.toUpperCase()) continue;
    const shouted = new RegExp(`${WORD_START}${escapeRegExp(value.toUpperCase())}${WORD_END}`, 'gu');
    result = result.replace(shouted, () => value);
  }
  return result;
}

const NAME_STARTERS = new Set([
  'são',
  'santa',
  'santo',
  'san',
  'saint',
  'dom',
  'dona',
  'nossa',
  'padre',
  'frei',
  'irmã',
  'presidente',
  'princesa',
  'vila',
  'jardim',
  'parque',
]);
const CAPITALIZED_RUN = /\p{Lu}[\p{L}\p{M}'’.-]*(?:\s+(?:(?:de|da|do|dos|das)\s+)?\p{Lu}[\p{L}\p{M}'’.-]*)*/gu;

export function titleCaseNames(text: string): string[] {
  const names: string[] = [];
  for (const run of text.matchAll(CAPITALIZED_RUN)) {
    const parts = [...run[0].matchAll(/\S+/gu)];
    const first = parts.findIndex((part) => NAME_STARTERS.has(part[0].toLowerCase()));
    const starter = parts[first];
    if (starter && first < parts.length - 1) names.push(run[0].slice(starter.index));
  }
  return names;
}

export function stripSpans(text: string, spans: readonly { start: number; end: number }[]): string {
  let result = '';
  let cursor = 0;
  for (const span of spans) {
    result += `${text.slice(cursor, span.start)} `;
    cursor = span.end;
  }
  return result + text.slice(cursor);
}
