import type { TranslationLanguage } from '../languages.js';
import { capitalizeLike, escapeRegExp, fold, WORD_END, WORD_START } from '../text.js';
import { appointmentTerms } from './appointments.js';
import { cancellationTerms } from './cancellation.js';
import type { GlossaryEntry } from './glossary-entry.js';
import { labTerms } from './lab.js';
import { medicationTerms } from './medications.js';
import { preparationTerms } from './preparation.js';
import { symptomTerms } from './symptoms.js';

export type { GlossaryEntry };

export const glossary: readonly GlossaryEntry[] = [
  ...appointmentTerms,
  ...cancellationTerms,
  ...symptomTerms,
  ...labTerms,
  ...preparationTerms,
  ...medicationTerms,
];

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

const matchers = new Map<TranslationLanguage, Matcher>();

function isAcronym(variant: string): boolean {
  return /^[\p{Lu}\p{N}-]+$/u.test(variant) && /\p{Lu}/u.test(variant);
}

function alternation(variants: Iterable<string>, flags: string): RegExp | null {
  const sorted = [...variants].sort((a, b) => b.length - a.length).map(escapeRegExp);
  return sorted.length === 0 ? null : new RegExp(`${WORD_START}(?:${sorted.join('|')})${WORD_END}`, flags);
}

function buildMatcher(language: TranslationLanguage): Matcher {
  const byFolded = new Map<string, GlossaryEntry>();
  const byAcronym = new Map<string, GlossaryEntry>();
  for (const entry of glossary) {
    for (const variant of entry[language]) {
      if (isAcronym(variant)) {
        if (!byAcronym.has(variant)) byAcronym.set(variant, entry);
      } else if (!byFolded.has(fold(variant))) byFolded.set(fold(variant), entry);
    }
  }
  return {
    folded: alternation(byFolded.keys(), 'gu'),
    acronyms: alternation(byAcronym.keys(), 'gu'),
    byFolded,
    byAcronym,
  };
}

function matcherFor(language: TranslationLanguage): Matcher {
  const cached = matchers.get(language);
  if (cached) return cached;
  const built = buildMatcher(language);
  matchers.set(language, built);
  return built;
}

function collect(source: string, pattern: RegExp | null, lookup: Map<string, GlossaryEntry>): GlossaryMatch[] {
  if (!pattern) return [];
  return [...source.matchAll(pattern)].flatMap((match) => {
    const entry = lookup.get(match[0]);
    return entry ? [{ start: match.index, end: match.index + match[0].length, entry }] : [];
  });
}

export function glossaryMatches(text: string, language: TranslationLanguage): GlossaryMatch[] {
  const matcher = matcherFor(language);
  return [
    ...collect(fold(text), matcher.folded, matcher.byFolded),
    ...collect(text, matcher.acronyms, matcher.byAcronym),
  ];
}

export function forcedTranslation(entry: GlossaryEntry, original: string, target: TranslationLanguage): string {
  const term = entry[target][0];
  return isAcronym(original) ? term : capitalizeLike(original, term);
}

export function containsVariant(text: string, variants: readonly string[]): boolean {
  const folded = fold(text);
  return variants.some((variant) =>
    isAcronym(variant)
      ? new RegExp(`${WORD_START}${escapeRegExp(variant)}${WORD_END}`, 'u').test(text)
      : new RegExp(`${WORD_START}${escapeRegExp(fold(variant))}${WORD_END}`, 'u').test(folded),
  );
}
