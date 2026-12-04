import { agreeBefore } from './agreement.js';
import {
  builtInGlossary,
  containsVariant,
  forcedTranslation,
  type Glossary,
  type GlossaryMatch,
} from './glossary/index.js';
import type { TranslationLanguage } from './languages.js';
import { PLACEHOLDER, type MaskedText, type Replacement } from './masking.js';
import { selectSpans } from './protection.js';
import { splitSentences } from './segments.js';
import { capitalizeLike, escapeRegExp, fold, words, WORD_END, WORD_START } from './text.js';

const NEXT_CAPITALIZED = /^\s+\p{Lu}/u;
const PREVIOUS_CAPITALIZED = /\p{Lu}\p{L}*\s+$/u;
const SENTENCE_END = /[.!?:;]$/u;

function insideProperName(text: string, start: number, end: number): boolean {
  const original = text.slice(start, end);
  if (!/^\p{Lu}/u.test(original) || original === original.toUpperCase()) return false;
  if (NEXT_CAPITALIZED.test(text.slice(end))) return true;
  const before = text.slice(0, start);
  const previous = PREVIOUS_CAPITALIZED.exec(before);
  if (!previous) return false;
  const earlier = before.slice(0, previous.index).trimEnd();
  return earlier.length > 0 && !SENTENCE_END.test(earlier);
}

export function glossaryHits(
  source: string,
  from: TranslationLanguage,
  glossary: Glossary = builtInGlossary,
): GlossaryMatch[] {
  return selectSpans(glossary.matches(source, from)).filter(({ start, end }) => !insideProperName(source, start, end));
}

const MIN_STEM = 5;
const STEM_SLACK = 2;

function commonPrefix(a: string, b: string): number {
  let length = 0;
  while (length < a.length && length < b.length && a.charAt(length) === b.charAt(length)) length += 1;
  return length;
}

const MAX_GLOSSARY_HITS = 100;

class FoldedText {
  readonly folded: string;
  private foldedWords: string[] | null = null;

  constructor(readonly text: string) {
    this.folded = fold(text);
  }

  get words(): string[] {
    this.foldedWords ??= words(this.text).map(fold);
    return this.foldedWords;
  }
}

export function acceptsTarget(output: string, variants: readonly string[], sourceVariants: readonly string[] = []): boolean {
  return acceptsFolded(new FoldedText(output), variants, sourceVariants);
}

function acceptsFolded(output: FoldedText, variants: readonly string[], sourceVariants: readonly string[]): boolean {
  if (containsVariant(output.text, variants, output.folded)) return true;
  const untranslated = new Set(sourceVariants.map(fold));
  const outputWords = output.words.filter((word) => !untranslated.has(word));
  return variants.some((variant) => {
    if (/\s/u.test(variant)) return false;
    const folded = fold(variant);
    const needed = Math.max(MIN_STEM, folded.length - STEM_SLACK);
    return outputWords.some((word) => commonPrefix(word, folded) >= needed);
  });
}

export function missingTerms(
  source: string,
  output: string,
  from: TranslationLanguage,
  to: TranslationLanguage,
  glossary: Glossary = builtInGlossary,
): GlossaryMatch[] {
  const folded = new FoldedText(output);
  return glossaryHits(source, from, glossary)
    .slice(0, MAX_GLOSSARY_HITS)
    .filter((hit) => !acceptsFolded(folded, hit.entry[to], hit.entry[from]));
}

export interface SubstitutionResult {
  text: string;
  remaining: GlossaryMatch[];
}

export function substituteUntranslated(
  source: string,
  output: string,
  missing: readonly GlossaryMatch[],
  to: TranslationLanguage,
): SubstitutionResult {
  let text = output;
  let folded = fold(output);
  const remaining: GlossaryMatch[] = [];
  for (const hit of missing) {
    const original = source.slice(hit.start, hit.end);
    const pattern = new RegExp(`${WORD_START}${escapeRegExp(fold(original))}${WORD_END}`, 'u');
    const found = pattern.exec(folded);
    if (!found) {
      remaining.push(hit);
      continue;
    }
    const end = found.index + found[0].length;
    const replacement = forcedTranslation(hit.entry, text.slice(found.index, end), to);
    text = text.slice(0, found.index) + replacement + text.slice(end);
    folded = folded.slice(0, found.index) + fold(replacement) + folded.slice(end);
  }
  return { text, remaining };
}

export function forcedReplacements(source: string, hits: readonly GlossaryMatch[], to: TranslationLanguage): Replacement[] {
  return hits.map(({ start, end, entry }) => ({ start, end, value: forcedTranslation(entry, source.slice(start, end), to) }));
}

export function agreeWithForced(translated: string, masked: MaskedText, to: TranslationLanguage): string {
  let text = translated;
  for (const match of [...translated.matchAll(PLACEHOLDER)].reverse()) {
    const slot = masked.slots[Number(match[1]) - 1];
    if (slot?.forced) text = agreeBefore(text, match.index, slot.value, to);
  }
  return text;
}

function normalizedSentence(text: string): string {
  return fold(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function collapseRepetition(source: string, output: string): string {
  if (splitSentences(source.trim()).length !== 1) return output;
  const sentences = splitSentences(output.trim());
  const first = sentences[0];
  if (!first || sentences.length < 2) return output;
  const key = normalizedSentence(first.text);
  return sentences.every((sentence) => normalizedSentence(sentence.text) === key) ? first.text : output;
}

export interface RepeatedWord {
  word: string;
  expand(translation: string): string;
}

const MIN_REPEATS = 2;

export function repeatedWord(text: string): RepeatedWord | null {
  const found = words(text).filter((word) => word.length > 1);
  const [word] = found;
  if (!word || found.length < MIN_REPEATS || new Set(found.map(fold)).size !== 1) return null;
  const pattern = new RegExp(`${WORD_START}${escapeRegExp(word)}${WORD_END}`, 'giu');
  if (!/^[\s\p{P}]*$/u.test(text.replace(pattern, ''))) return null;
  return {
    word: word.toLowerCase(),
    expand: (translation) => {
      const value = translation.trim().replace(/[.!?…]+$/u, '').toLowerCase();
      return text.replace(pattern, (match) => capitalizeLike(match, value));
    },
  };
}
