import { LruCache } from '../../lib/lru-cache.js';
import { sha256Hex } from '../../lib/hash.js';
import { translationLanguages, type TranslationLanguage } from '../languages.js';
import { normalizeForTranslation } from '../normalization.js';
import { splitSentences } from '../segments.js';
import { escapeRegExp, fold, WORD_END, WORD_START } from '../text.js';
import type { GlossaryEntry } from './glossary-entry.js';

export interface GlossaryMatch {
  start: number;
  end: number;
  entry: GlossaryEntry;
}

interface Matcher {
  folded: RegExp | null;
  acronyms: RegExp | null;
  byFolded: Map<string, GlossaryEntry>;
  byAcronym: Map<string, GlossaryEntry>;
}

const DIGEST_ENTRIES = 5000;

interface View {
  text: string;
  folded: string;
}

const viewOf = (text: string): View => ({ text, folded: fold(text) });

export function isAcronym(variant: string): boolean {
  return /^[\p{Lu}\p{N}-]+$/u.test(variant) && /\p{Lu}/u.test(variant);
}

export function variantKey(variant: string): string {
  return isAcronym(variant) ? variant : fold(variant);
}

function alternation(variants: Iterable<string>, flags: string): RegExp | null {
  const sorted = [...variants].sort((a, b) => b.length - a.length).map(escapeRegExp);
  return sorted.length === 0 ? null : new RegExp(`${WORD_START}(?:${sorted.join('|')})${WORD_END}`, flags);
}

function buildMatcher(entries: readonly GlossaryEntry[], language: TranslationLanguage): Matcher {
  const byFolded = new Map<string, GlossaryEntry>();
  const byAcronym = new Map<string, GlossaryEntry>();
  for (const entry of entries) {
    for (const variant of entry[language]) {
      const lookup = isAcronym(variant) ? byAcronym : byFolded;
      const key = variantKey(variant);
      if (!lookup.has(key)) lookup.set(key, entry);
    }
  }
  return {
    folded: alternation(byFolded.keys(), 'gu'),
    acronyms: alternation(byAcronym.keys(), 'gu'),
    byFolded,
    byAcronym,
  };
}

function collect(source: string, pattern: RegExp | null, lookup: Map<string, GlossaryEntry>): GlossaryMatch[] {
  if (!pattern) return [];
  return [...source.matchAll(pattern)].flatMap((match) => {
    const entry = lookup.get(match[0]);
    return entry ? [{ start: match.index, end: match.index + match[0].length, entry }] : [];
  });
}

export class Glossary {
  readonly version: string;
  private readonly matchers = new Map<TranslationLanguage, Matcher>();
  private readonly digests = new LruCache<string>(DIGEST_ENTRIES);

  constructor(readonly entries: readonly GlossaryEntry[]) {
    this.version = sha256Hex(JSON.stringify(entries));
  }

  warm(): this {
    for (const language of translationLanguages) this.matcher(language);
    return this;
  }

  matches(text: string, language: TranslationLanguage): GlossaryMatch[] {
    return this.matchesView({ text, folded: fold(text) }, language);
  }

  digestFor(text: string): string {
    const key = sha256Hex(text);
    const cached = this.digests.get(key);
    if (cached !== undefined) return cached;
    const sentences = splitSentences(text).map((sentence) => sentence.text);
    const raw = viewOf(text);
    const used = new Set<string>();
    for (const language of translationLanguages) {
      const normalized = [text, ...sentences].map((part) => viewOf(normalizeForTranslation(part, language)));
      for (const view of [raw, ...normalized]) {
        for (const { entry } of this.matchesView(view, language)) used.add(JSON.stringify(entry));
      }
    }
    const digest = sha256Hex(JSON.stringify([...used].sort()));
    this.digests.set(key, digest);
    return digest;
  }

  private matchesView({ text, folded }: View, language: TranslationLanguage): GlossaryMatch[] {
    const matcher = this.matcher(language);
    return [
      ...collect(folded, matcher.folded, matcher.byFolded),
      ...collect(text, matcher.acronyms, matcher.byAcronym),
    ];
  }

  private matcher(language: TranslationLanguage): Matcher {
    const cached = this.matchers.get(language);
    if (cached) return cached;
    const built = buildMatcher(this.entries, language);
    this.matchers.set(language, built);
    return built;
  }
}
