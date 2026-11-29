import { describe, expect, it } from 'vitest';
import { detectLanguage } from '@/translation/detection/detect-language.js';
import {
  detectionAccuracy as accuracy,
  loadCorpus,
  segmentAccuracy,
  SHORT_TEXT as SHORT,
} from '../scripts/translation-corpus.js';

it('has enough realistic texts in the golden corpus to measure', () => {
  expect(loadCorpus('golden').length).toBeGreaterThanOrEqual(300);
});

describe.each(['golden', 'heldout'] as const)('detectLanguage on the %s corpus', (name) => {
  const corpus = loadCorpus(name);
  const single = corpus.filter((item) => item.language !== 'mixed');

  it('gets at least 99% of texts with 20 characters or more right', async () => {
    const { rate, misses } = await accuracy(single.filter((item) => item.text.length >= SHORT));
    expect(rate, misses.join('\n')).toBeGreaterThanOrEqual(0.99);
  });

  it('gets at least 95% of shorter texts right, abstaining on untranslatable ones', async () => {
    const { rate, misses } = await accuracy(single.filter((item) => item.text.length < SHORT));
    expect(rate, misses.join('\n')).toBeGreaterThanOrEqual(0.95);
  });

  it('detects each sentence of mixed texts', async () => {
    const { total, misses } = await segmentAccuracy(corpus);
    expect(total).toBeGreaterThanOrEqual(10);
    expect(misses, misses.join('\n')).toEqual([]);
  });

  it('never translates texts the corpus marks as untranslatable', async () => {
    for (const item of corpus.filter((entry) => entry.language === null)) {
      expect(await detectLanguage(item.text, { authorLocale: item.authorLocale }), item.text).toBeNull();
    }
  });
});

describe('detectLanguage', () => {
  it('abstains on numbers, codes, units, dates and protected names', async () => {
    for (const text of ['120/80 mmHg', 'TSH 2,5 mUI/L', '15/03/2026 às 14h30', 'Dra. Ana Paula Souza', '👍', 'ok']) {
      expect(await detectLanguage(text, { authorLocale: 'pt' }), text).toBeNull();
    }
    expect(await detectLanguage('Marta Quintela', { protectedTerms: ['Marta Quintela'] })).toBeNull();
  });

  it('hears common English phrases and Spanish sentences over a Portuguese author or greeting', async () => {
    expect((await detectLanguage('Personal reasons', { authorLocale: 'pt' }))?.language).toBe('en');
    expect((await detectLanguage('Olá, soy argentina.', { authorLocale: 'pt' }))?.language).toBe('es');
  });

  it('follows the author locale on ambiguous short texts', async () => {
    expect((await detectLanguage('no', { authorLocale: 'en' }))?.language).toBe('en');
    expect((await detectLanguage('no', { authorLocale: 'es' }))?.language).toBe('es');
  });

  it('only answers with one of the candidates', async () => {
    const detected = await detectLanguage('Necesito reprogramar mi cita con el cardiólogo.', { candidates: ['pt', 'en'] });
    expect(['pt', 'en']).toContain(detected?.language);
  });

  it('reports a confidence between 0 and 1', async () => {
    const detected = await detectLanguage('Paciente relata dor no peito ao subir escadas.', { authorLocale: 'pt' });
    expect(detected?.language).toBe('pt');
    expect(detected?.confidence).toBeGreaterThan(0.5);
    expect(detected?.confidence).toBeLessThanOrEqual(1);
  });
});
