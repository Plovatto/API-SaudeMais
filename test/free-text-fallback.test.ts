import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { FreeTextTranslator } from '@/modules/content-translations/content-translations.free-text.js';
import { TranslationService, type Translator } from '@/translation/index.js';
import { createTestDb } from './support/create-test-db.js';
import { fixedClock } from './support/fixed-clock.js';
import { START } from './support/users.js';

vi.mock('eld/small', () => {
  throw new Error('statistical detector unavailable');
});
vi.mock('fasttext.wasm.js', () => {
  throw new Error('statistical detector unavailable');
});

const calls: { text: string; from: string }[] = [];
const translator: Translator = {
  version: 'fallback-test-1',
  translate: (text, from, to) => {
    calls.push({ text, from });
    return Promise.resolve(`[${from}>${to}] ${text}`);
  },
  close: () => Promise.resolve(),
};

describe('free text with an inconclusive language', () => {
  it('translates from the author locale, else the default locale, instead of leaving the text alone', async () => {
    const freeText = new FreeTextTranslator(await createTestDb(), new TranslationService(translator), fixedClock(START));
    const text = 'Zzxq bvvk';
    const item = { entity: 'doctor_time_off' as const, field: 'reason', text, sourceLocale: null };

    const fromAuthor = await freeText.translate([{ ...item, id: randomUUID(), authorLocale: 'en' }], 'pt');
    const fromDefault = await freeText.translate([{ ...item, id: randomUUID() }], 'en');
    const sameAsDefault = await freeText.translate([{ ...item, id: randomUUID() }], 'pt');

    expect(fromAuthor).toEqual([`[en>pt] ${text}`]);
    expect(fromDefault).toEqual([`[pt>en] ${text}`]);
    expect(sameAsDefault).toEqual([text]);
    expect(calls.map(({ from }) => from)).toEqual(['en', 'pt']);
  }, 60_000);
});
