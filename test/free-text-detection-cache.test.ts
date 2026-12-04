import { describe, expect, it, vi } from 'vitest';
import { FreeTextTranslator } from '@/modules/content-translations/content-translations.free-text.js';
import type { detectLanguage } from '@/translation/detection/detect-language.js';
import { TranslationService, type Translator } from '@/translation/index.js';
import { createTestDb } from './support/create-test-db.js';
import { fixedClock } from './support/fixed-clock.js';
import { START } from './support/users.js';

const detections = vi.hoisted(() => ({ count: 0 }));

vi.mock('@/translation/detection/detect-language.js', async (importOriginal) => {
  const original = await importOriginal<{ detectLanguage: typeof detectLanguage }>();
  return {
    ...original,
    detectLanguage: (...args: Parameters<typeof original.detectLanguage>) => {
      detections.count += 1;
      return original.detectLanguage(...args);
    },
  };
});

const idle: Translator = { version: 'detection-cache-1', translate: () => Promise.resolve(null), close: () => Promise.resolve() };

describe('free text language detection', () => {
  const text = 'Pesquisa de sangue oculto nas fezes';
  const item = (field: string) => ({ entity: 'doctor_time_off' as const, id: 'a', field, text, sourceLocale: null });

  it('detects the same text once while it stays cached', async () => {
    const clock = fixedClock(START);
    const freeText = new FreeTextTranslator(await createTestDb(), new TranslationService(idle), clock);
    detections.count = 0;

    expect(await freeText.translate([item('reason')], 'pt')).toEqual([text]);
    expect(await freeText.translate([item('other'), item('reason')], 'pt')).toEqual([text, text]);
    expect(detections.count).toBe(1);

    clock.advance(2 * 60 * 60_000);
    await freeText.translate([item('reason')], 'pt');
    expect(detections.count).toBe(2);
  });
});
