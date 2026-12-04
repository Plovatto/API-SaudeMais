import type { ResultPayloadItem } from '../../database/schema/exam-results.js';
import { locales, perLocale, type Locale } from '../../lib/locale.js';

interface NumericRange {
  low: number;
  high: number;
}

const DOT_GROUPS = String.raw`-?[1-9]\d{0,2}(?:\.\d{3})+(?:,\d+)?`;
const COMMA_GROUPS = String.raw`-?[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?`;
const PLAIN = String.raw`-?\d+(?:[.,]\d+)?`;
const NUMBER = `(${DOT_GROUPS}|${COMMA_GROUPS}|${PLAIN})`;
const RANGE = new RegExp(String.raw`^\s*${NUMBER}\s*(a|até|to|-|–|—)\s*${NUMBER}\s*$`, 'i');
const DOT_THOUSANDS = new RegExp(String.raw`^${DOT_GROUPS}$`);
const COMMA_THOUSANDS = new RegExp(String.raw`^${COMMA_GROUPS}$`);
const DOT_DECIMAL = /^-?\d+\.\d+$/;
const COMMA_THEN_DOT = /,\d{3}\./;

interface ReadNumber {
  value: number;
  decimals: number;
}

function decimalsAfter(side: string, separator: string | null): number {
  return separator && side.includes(separator) ? side.length - side.lastIndexOf(separator) - 1 : 0;
}

function readNumbers(sides: readonly string[], english: boolean): ReadNumber[] | null {
  const withComma = sides.filter((side) => side.includes(','));
  const commaGroups =
    withComma.length > 0 &&
    withComma.every((side) => COMMA_THOUSANDS.test(side)) &&
    (english || sides.some((side) => COMMA_THEN_DOT.test(side)));
  const dotIsDecimal = commaGroups || sides.some((side) => DOT_DECIMAL.test(side) && !DOT_THOUSANDS.test(side));
  const numbers = sides.map((side): ReadNumber => {
    if (commaGroups) return { value: Number(side.replaceAll(',', '')), decimals: decimalsAfter(side, '.') };
    if (side.includes(',')) {
      return { value: Number(side.replaceAll('.', '').replace(',', '.')), decimals: decimalsAfter(side, ',') };
    }
    if (!dotIsDecimal && DOT_THOUSANDS.test(side)) return { value: Number(side.replaceAll('.', '')), decimals: 0 };
    return { value: Number(side), decimals: decimalsAfter(side, dotIsDecimal ? '.' : null) };
  });
  return numbers.every(({ value }) => Number.isFinite(value)) ? numbers : null;
}

function rangeOf(text: string | null): ReadNumber[] | null {
  const match = text ? RANGE.exec(text.normalize('NFC')) : null;
  const [, first, joiner, second] = match ?? [];
  if (!first || !second || !joiner) return null;
  const [low, high] = readNumbers([first, second], joiner.toLowerCase() === 'to') ?? [];
  return low && high && low.value < high.value ? [low, high] : null;
}

export function parseReferenceRange(text: string | null): NumericRange | null {
  const [low, high] = rangeOf(text) ?? [];
  return low && high ? { low: low.value, high: high.value } : null;
}

const bounds = ['upTo', 'above', 'below'] as const;
type Bound = (typeof bounds)[number];

const boundWords: Record<Locale, Record<Bound, readonly [string, ...string[]]>> = {
  pt: { upTo: ['até'], above: ['acima de', 'maior que', 'superior a'], below: ['abaixo de', 'menor que', 'inferior a'] },
  en: { upTo: ['up to'], above: ['above', 'greater than', 'over'], below: ['below', 'less than', 'under'] },
};

const rangeJoiner: Record<Locale, string> = { pt: 'a', en: 'to' };

interface BoundWord {
  bound: Bound;
  locale: Locale;
}

const boundOf = new Map<string, BoundWord>(
  locales.flatMap((locale) =>
    bounds.flatMap((bound) => boundWords[locale][bound].map((word): [string, BoundWord] => [word, { bound, locale }])),
  ),
);

const COMPARED = new RegExp(String.raw`^\s*(<=|>=|<|>|≤|≥)\s*${NUMBER}\s*$`);
const WORDED = new RegExp(String.raw`^\s*(${[...boundOf.keys()].join('|')})\s+${NUMBER}\s*$`, 'i');

const numberFormat = perLocale((tag) => {
  const byDecimals = new Map<number, Intl.NumberFormat>();
  return (decimals: number) => {
    const format =
      byDecimals.get(decimals) ??
      new Intl.NumberFormat(tag, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
    byDecimals.set(decimals, format);
    return format;
  };
});

function formatNumber({ value, decimals }: ReadNumber, locale: Locale): string {
  return numberFormat(locale)(decimals).format(value);
}

interface Prefix {
  word: string;
  english: boolean;
}

function formatSingle(match: RegExpExecArray | null, locale: Locale, prefix: (head: string) => Prefix | undefined) {
  const [, head, side] = match ?? [];
  const found = head ? prefix(head) : undefined;
  const [number] = found && side ? (readNumbers([side], found.english) ?? []) : [];
  return found && number ? `${found.word} ${formatNumber(number, locale)}` : null;
}

export function formatReferenceRange(text: string | null, locale: Locale): string | null {
  if (!text) return text;
  const normalized = text.normalize('NFC');
  const range = rangeOf(normalized);
  if (range) return range.map((side) => formatNumber(side, locale)).join(` ${rangeJoiner[locale]} `);
  const worded = (head: string): Prefix | undefined => {
    const found = boundOf.get(head.toLowerCase());
    return found && { word: boundWords[locale][found.bound][0], english: found.locale === 'en' };
  };
  return (
    formatSingle(COMPARED.exec(normalized), locale, (head) => ({ word: head, english: false })) ??
    formatSingle(WORDED.exec(normalized), locale, worded) ??
    text
  );
}

export function flagAgainstRange<Item extends Pick<ResultPayloadItem, 'value' | 'referenceRange' | 'flag'>>(
  item: Item,
): Item {
  const { value } = item;
  const range = typeof value === 'number' ? parseReferenceRange(item.referenceRange) : null;
  if (typeof value !== 'number' || !range) return item;
  const outside = value < range.low ? 'low' : value > range.high ? 'high' : null;
  if (!outside) return { ...item, flag: 'normal' };
  return { ...item, flag: item.flag === 'critical' ? 'critical' : outside };
}
