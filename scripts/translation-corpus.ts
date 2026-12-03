import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { detectLanguage } from '../src/translation/detection/detect-language.js';
import { containsVariant, glossary } from '../src/translation/glossary/index.js';
import { translationLanguages, type TranslationLanguage } from '../src/translation/languages.js';

const language = z.enum(translationLanguages);
const perLanguage = <T extends z.ZodType>(value: T) => z.partialRecord(language, value);

const item = z.object({
  id: z.string(),
  text: z.string().min(1),
  language: z.union([language, z.literal('mixed'), z.null()]),
  authorLocale: language,
  category: z.string(),
  alsoAccept: z.array(language).optional(),
  protectedTerms: z.array(z.string()).optional(),
  references: perLanguage(z.string()).optional(),
  mustContain: perLanguage(z.array(z.string())).optional(),
  segments: z.array(z.object({ text: z.string(), language })).optional(),
});

export type CorpusItem = z.infer<typeof item>;
export type CorpusName = 'golden' | 'heldout';

const files: Record<CorpusName, string[]> = {
  golden: ['pt', 'en', 'untranslatable', 'mixed'],
  heldout: ['heldout'],
};

export const SHORT_TEXT = 20;
const CHRF_ORDER = 6;
const CHRF_BETA = 2;

export function loadCorpus(name: CorpusName = 'golden'): CorpusItem[] {
  return files[name].flatMap((file) =>
    z.array(item).parse(JSON.parse(readFileSync(new URL(`../test/translation-corpus/${file}.json`, import.meta.url), 'utf8'))),
  );
}

export function acceptedLanguages(entry: CorpusItem): (string | null)[] {
  return [entry.language, ...(entry.alsoAccept ?? [])];
}

export async function detectionAccuracy(items: readonly CorpusItem[]) {
  const misses: string[] = [];
  for (const entry of items) {
    const detected = await detectLanguage(entry.text, {
      authorLocale: entry.authorLocale,
      protectedTerms: entry.protectedTerms,
    });
    if (!acceptedLanguages(entry).includes(detected?.language ?? null)) {
      misses.push(`${entry.id} ${JSON.stringify(entry.text)} expected ${entry.language} got ${detected?.language ?? null}`);
    }
  }
  return { total: items.length, correct: items.length - misses.length, rate: (items.length - misses.length) / items.length, misses };
}

export async function segmentAccuracy(items: readonly CorpusItem[]) {
  const misses: string[] = [];
  const segments = items.flatMap((entry) => (entry.segments ?? []).map((segment) => ({ ...segment, entry })));
  for (const segment of segments) {
    const detected = await detectLanguage(segment.text, { authorLocale: segment.entry.authorLocale });
    if (detected?.language !== segment.language) misses.push(`${segment.entry.id} ${segment.text} got ${detected?.language}`);
  }
  return { total: segments.length, correct: segments.length - misses.length, misses };
}

export function containsTerm(text: string, term: string, target: TranslationLanguage): boolean {
  if (text.includes(term) || text.includes(term.charAt(0).toUpperCase() + term.slice(1))) return true;
  return glossary.some((entry) => entry[target][0] === term && containsVariant(text, entry[target]));
}

function ngrams(text: string, size: number): Map<string, number> {
  const chars = [...text.replace(/\s+/gu, '')];
  const counts = new Map<string, number>();
  for (let index = 0; index + size <= chars.length; index += 1) {
    const gram = chars.slice(index, index + size).join('');
    counts.set(gram, (counts.get(gram) ?? 0) + 1);
  }
  return counts;
}

export function chrF(hypothesis: string, reference: string): number {
  let precision = 0;
  let recall = 0;
  let orders = 0;
  for (let size = 1; size <= CHRF_ORDER; size += 1) {
    const hyp = ngrams(hypothesis, size);
    const ref = ngrams(reference, size);
    const hypTotal = [...hyp.values()].reduce((sum, value) => sum + value, 0);
    const refTotal = [...ref.values()].reduce((sum, value) => sum + value, 0);
    if (hypTotal === 0 || refTotal === 0) continue;
    let overlap = 0;
    for (const [gram, count] of hyp) overlap += Math.min(count, ref.get(gram) ?? 0);
    precision += overlap / hypTotal;
    recall += overlap / refTotal;
    orders += 1;
  }
  if (orders === 0) return 0;
  const p = precision / orders;
  const r = recall / orders;
  const beta2 = CHRF_BETA ** 2;
  return p + r === 0 ? 0 : (100 * (1 + beta2) * p * r) / (beta2 * p + r);
}
