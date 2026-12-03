import { translationLanguages, type TranslationLanguage } from '../languages.js';
import { capitalizeLike, escapeRegExp, fold, WORD_END, WORD_START } from '../text.js';
import { appointmentTerms } from './appointments.js';
import { cancellationTerms } from './cancellation.js';
import type { GlossaryEntry } from './glossary-entry.js';
import { Glossary, isAcronym, variantKey, type GlossaryMatch } from './glossary.js';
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

const termKeys = (entry: GlossaryEntry): string[] =>
  translationLanguages.flatMap((language) => entry[language].map((variant) => `${language}:${variantKey(variant)}`));

export function extendGlossary(generated: readonly GlossaryEntry[]): Glossary {
  const taken = new Set(glossary.flatMap(termKeys));
  const added = generated.filter((entry) => {
    const keys = termKeys(entry);
    if (keys.some((key) => taken.has(key))) return false;
    for (const key of keys) taken.add(key);
    return true;
  });
  return new Glossary([...glossary, ...added]).warm();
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
