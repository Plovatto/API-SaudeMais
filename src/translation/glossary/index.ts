import type { TranslationLanguage } from '../languages.js';
import { capitalizeLike, escapeRegExp, fold, WORD_END, WORD_START } from '../text.js';
import { appointmentTerms } from './appointments.js';
import { cancellationTerms } from './cancellation.js';
import type { GlossaryEntry } from './glossary-entry.js';
import { Glossary, isAcronym, type GlossaryMatch } from './glossary.js';
import { labTerms } from './lab.js';
import { medicationTerms } from './medications.js';
import { preparationTerms } from './preparation.js';
import { symptomTerms } from './symptoms.js';

export type { GlossaryEntry, GlossaryMatch };
export { Glossary };

export const glossary: readonly GlossaryEntry[] = [
  ...appointmentTerms,
  ...cancellationTerms,
  ...symptomTerms,
  ...labTerms,
  ...preparationTerms,
  ...medicationTerms,
];

export const builtInGlossary = new Glossary(glossary);

export interface GlossarySource {
  current(): Promise<Glossary>;
}

export const builtInGlossarySource: GlossarySource = { current: () => Promise.resolve(builtInGlossary) };

export function builtInKey(entry: GlossaryEntry): string {
  return fold(entry.pt[0])
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
}

export const builtInEntries: ReadonlyMap<string, GlossaryEntry> = new Map(glossary.map((entry) => [builtInKey(entry), entry]));

export interface GlossaryOverride {
  builtInKey: string | null;
  active: boolean;
  terms: GlossaryEntry | null;
}

export function mergeGlossary(overrides: readonly GlossaryOverride[]): Glossary {
  const replaced = new Set(overrides.flatMap(({ builtInKey: key }) => (key === null ? [] : [key])));
  const admin = overrides.flatMap(({ builtInKey: key, active, terms }) =>
    active && terms && (key === null || builtInEntries.has(key)) ? [terms] : [],
  );
  const builtIns = [...builtInEntries].flatMap(([key, entry]) => (replaced.has(key) ? [] : [entry]));
  return new Glossary([...admin, ...builtIns]).warm();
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
