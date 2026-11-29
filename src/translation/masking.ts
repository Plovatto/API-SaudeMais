import { AMBIGUOUS_ARTICLES } from './agreement.js';
import type { TranslationLanguage } from './languages.js';
import { protectedSpans, selectSpans, startsWithTitle } from './protection.js';
import { capitalizeLike } from './text.js';
import { timePhrases } from './time-phrases.js';

export interface Replacement {
  start: number;
  end: number;
  value: string;
}

export interface MaskSlot {
  placeholder: string;
  value: string;
  forced: boolean;
}

export interface MaskedText {
  text: string;
  slots: MaskSlot[];
}

export interface MaskOptions {
  protectedTerms?: readonly string[] | undefined;
  languages?: { source: TranslationLanguage; target: TranslationLanguage } | undefined;
  forced?: readonly Replacement[] | undefined;
}

const OPEN = '⟦';
const CLOSE = '⟧';
export const PLACEHOLDER = /⟦\s*(\d+)\s*⟧/gu;

interface Candidate extends Replacement {
  forced: boolean;
}

const ARTICLE_WINDOW = 12;

const articles: Record<TranslationLanguage, { pattern: RegExp | null; feminine: string; masculine: string }> = {
  pt: { pattern: /(?<!\p{L})(a|o)\s+$/iu, feminine: 'a', masculine: 'o' },
  es: { pattern: /(?<!\p{L})(la|el)\s+$/iu, feminine: 'la', masculine: 'el' },
  en: { pattern: null, feminine: '', masculine: '' },
};

function withArticle(text: string, start: number, end: number, options: MaskOptions): Candidate {
  const name = text.slice(start, end);
  const languages = options.languages;
  const before = text.slice(Math.max(0, start - ARTICLE_WINDOW), start);
  const found = languages ? articles[languages.source].pattern?.exec(before) : null;
  const article = found?.[1] ?? '';
  const ambiguous = AMBIGUOUS_ARTICLES.has(article.toLowerCase()) && !startsWithTitle(name);
  if (!languages || !found || ambiguous) return { start, end, value: name, forced: false };
  const target = articles[languages.target];
  const localized = ['a', 'la'].includes(article.toLowerCase()) ? target.feminine : target.masculine;
  const value = localized ? `${capitalizeLike(article, localized)} ${name}` : capitalizeLike(article, name);
  return { start: start - before.length + found.index, end, value, forced: false };
}

function invariants(text: string, options: MaskOptions): Candidate[] {
  const phrases = options.languages
    ? timePhrases(text, options.languages.source, options.languages.target).map((phrase) => ({ ...phrase, forced: false }))
    : [];
  const spans = protectedSpans(text, options.protectedTerms).map(({ start, end, kind }) =>
    kind === 'term' ? withArticle(text, start, end, options) : { start, end, value: text.slice(start, end), forced: false },
  );
  return [...phrases, ...spans];
}

export function mask(text: string, options: MaskOptions = {}): MaskedText | null {
  if (text.includes(OPEN) || text.includes(CLOSE)) return null;
  const forced = (options.forced ?? []).map((replacement) => ({ ...replacement, forced: true }));
  const spans = selectSpans([...forced, ...invariants(text, options)]);
  const slots: MaskSlot[] = [];
  let masked = '';
  let cursor = 0;
  for (const span of spans) {
    const placeholder = `${OPEN}${slots.length + 1}${CLOSE}`;
    slots.push({ placeholder, value: span.value, forced: span.forced });
    masked += text.slice(cursor, span.start) + placeholder;
    cursor = span.end;
  }
  return { text: masked + text.slice(cursor), slots };
}

export function placeholdersIntact(translated: string, masked: MaskedText): boolean {
  const seen = new Map<number, number>();
  for (const match of translated.matchAll(PLACEHOLDER)) {
    const index = Number(match[1]);
    seen.set(index, (seen.get(index) ?? 0) + 1);
  }
  return seen.size === masked.slots.length && masked.slots.every((_, index) => seen.get(index + 1) === 1);
}

export function unmask(translated: string, masked: MaskedText): string | null {
  if (!placeholdersIntact(translated, masked)) return null;
  const spaced = masked.text.includes(`${CLOSE}${OPEN}`) ? translated : translated.replaceAll(`${CLOSE}${OPEN}`, `${CLOSE} ${OPEN}`);
  const restored = spaced.replace(PLACEHOLDER, (_, index: string) => masked.slots[Number(index) - 1]?.value ?? '');
  return restored.includes(OPEN) || restored.includes(CLOSE) ? null : restored;
}
