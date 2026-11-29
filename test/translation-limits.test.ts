import { describe, expect, it } from 'vitest';
import { detectLanguage } from '@/translation/detection/detect-language.js';
import { builtInGlossary, mergeGlossary } from '@/translation/glossary/index.js';
import { mask } from '@/translation/masking.js';
import { MAX_GLOSSARY_ENTRIES, MAX_GLOSSARY_TERMS } from '@/database/schema/translation-glossary.js';
import { normalizeForTranslation } from '@/translation/normalization.js';
import { protectedSpans } from '@/translation/protection.js';
import { splitSentences } from '@/translation/segments.js';

const LENGTH = 5000;
const BUDGET_MS = 200;

const adversarial = {
  digits: '1'.repeat(LENGTH),
  decimals: '1,'.repeat(LENGTH / 2),
  email: `${'a'.repeat(LENGTH - 1)}@`,
  urls: 'www.'.repeat(LENGTH / 4),
  dots: `${'.'.repeat(LENGTH - 1)}x`,
  letters: `${'a'.repeat(LENGTH - 1)}.`,
  units: '1 '.repeat(LENGTH / 2),
  words: 'nao cao sao '.repeat(LENGTH / 12),
};

function elapsed(run: () => unknown): number {
  const started = performance.now();
  run();
  return performance.now() - started;
}

describe('translation helpers on adversarial input', () => {
  it.each(Object.entries(adversarial))('handle %s of 5000 characters within the budget', async (_name, text) => {
    await detectLanguage('aquecimento', { authorLocale: 'pt' });
    expect(elapsed(() => protectedSpans(text))).toBeLessThan(BUDGET_MS);
    expect(elapsed(() => splitSentences(text))).toBeLessThan(BUDGET_MS);
    expect(elapsed(() => normalizeForTranslation(text, 'pt'))).toBeLessThan(BUDGET_MS);
    expect(elapsed(() => mask(text, { languages: { source: 'pt', target: 'en' } }))).toBeLessThan(BUDGET_MS);
    expect(elapsed(() => builtInGlossary.matches(text, 'pt'))).toBeLessThan(BUDGET_MS);
    const started = performance.now();
    await detectLanguage(text, { authorLocale: 'pt' });
    expect(performance.now() - started).toBeLessThan(BUDGET_MS);
  });
});

describe('largest administrator glossary', () => {
  const variants = (language: string, entry: number) =>
    Array.from({ length: MAX_GLOSSARY_TERMS }, (_, index) => `termo ${language} ${entry} variante ${index}`) as [string, ...string[]];
  const merged = mergeGlossary(
    Array.from({ length: MAX_GLOSSARY_ENTRIES }, (_, entry) => ({
      builtInKey: null,
      active: true,
      terms: { pt: variants('pt', entry), en: variants('en', entry), es: variants('es', entry) },
    })),
  );

  it.each(Object.entries(adversarial))('matches and digests %s of 5000 characters within the budget', (_name, text) => {
    expect(elapsed(() => merged.matches(text, 'pt'))).toBeLessThan(BUDGET_MS);
    expect(elapsed(() => merged.digestFor(text))).toBeLessThan(BUDGET_MS * 3);
  });
});
