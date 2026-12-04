import { describe, expect, it, vi } from 'vitest';
import { Glossary } from '@/translation/glossary/index.js';
import type { TranslationLanguage } from '@/translation/languages.js';
import {
  MAX_CHUNK_LENGTH,
  MAX_DOCUMENT_LENGTH,
  MAX_SENTENCES,
  MAX_TEXT_LENGTH,
  TranslationService,
} from '@/translation/translation-service.js';
import { noneTranslator, type Translator } from '@/translation/translator.js';
import { containsTerm, loadCorpus } from '../scripts/translation-corpus.js';

function fakeTranslator(transform: (text: string, from: TranslationLanguage, to: TranslationLanguage) => string | null) {
  const calls: { text: string; from: TranslationLanguage; to: TranslationLanguage }[] = [];
  const close = vi.fn(() => Promise.resolve());
  const translator: Translator = {
    version: 'fake-1',
    translate: (text, from, to) => {
      calls.push({ text, from, to });
      return Promise.resolve(transform(text, from, to));
    },
    close,
  };
  return { translator, calls, close };
}

describe('TranslationService', () => {
  it('returns texts already in the target language unchanged without calling the engine', async () => {
    const { translator, calls } = fakeTranslator((text) => `EN(${text})`);
    const service = new TranslationService(translator);
    const text = 'Please bring your previous test results to the appointment.';
    expect(await service.translate(text, { target: 'en', authorLocale: 'en' })).toEqual({
      text,
      source: 'en',
      translated: false,
    });
    expect(calls).toHaveLength(0);
  });

  it('never sends untranslatable texts to the engine', async () => {
    const { translator, calls } = fakeTranslator((text) => `X(${text})`);
    const service = new TranslationService(translator);
    expect(await service.translate('120/80 mmHg', { target: 'en', authorLocale: 'pt' })).toEqual({
      text: '120/80 mmHg',
      source: null,
      translated: false,
    });
    expect(calls).toHaveLength(0);
  });

  it('normalizes and masks only invariants around the engine, localizing time phrases', async () => {
    const { translator, calls } = fakeTranslator((text) =>
      text.replace('não vou poder ir', 'I will not be able to go').replace('dia', 'on'),
    );
    const service = new TranslationService(translator);
    const result = await service.translate('nao vou poder ir dia 15/03 às 14h, Dra. Marta Quintela', {
      target: 'en',
      authorLocale: 'pt',
      protectedTerms: ['Marta Quintela'],
    });
    expect(calls[0]?.text).toBe('não vou poder ir dia ⟦1⟧ ⟦2⟧, ⟦3⟧');
    expect(result).toEqual({
      text: 'I will not be able to go on 15/03 at 14h, Dra. Marta Quintela',
      source: 'pt',
      translated: true,
    });
  });

  it('keeps the engine output when it already uses an accepted glossary translation', async () => {
    const { translator, calls } = fakeTranslator(() => 'I have a fever and a headache.');
    const service = new TranslationService(translator);
    const result = await service.translate('Estou com febre e dor de cabeça.', { target: 'en', authorLocale: 'pt' });
    expect(result.text).toBe('I have a fever and a headache.');
    expect(calls).toHaveLength(1);
  });

  it('retries with the missing glossary term protected and fixes the article', async () => {
    const { translator, calls } = fakeTranslator((text) =>
      text.includes('⟦1⟧') ? 'Preciso remarcar meu ⟦1⟧.' : 'Preciso remarcar meu compromisso.',
    );
    const service = new TranslationService(translator);
    const result = await service.translate('I need to reschedule my appointment.', { target: 'pt', authorLocale: 'en' });
    expect(calls.map((call) => call.text)).toEqual(['I need to reschedule my appointment.', 'I need to reschedule my ⟦1⟧.']);
    expect(result.text).toBe('Preciso remarcar minha consulta.');
  });

  it('keeps the first output when the retry loses a placeholder', async () => {
    const { translator } = fakeTranslator((text) => (text.includes('⟦') ? 'I need it.' : 'I need a blood count.'));
    const service = new TranslationService(translator);
    const result = await service.translate('Preciso de um hemograma.', { target: 'en', authorLocale: 'pt' });
    expect(result.text).toBe('I need a blood count.');
  });

  it('falls back to translating without masks when the engine drops a placeholder', async () => {
    const { translator, calls } = fakeTranslator((text) => (text.includes('⟦') ? 'Result is high.' : `EN:${text}`));
    const service = new TranslationService(translator);
    const result = await service.translate('O resultado deu 250 mg/dL, bem alto.', { target: 'en', authorLocale: 'pt' });
    expect(calls).toHaveLength(2);
    expect(result).toEqual({ text: 'EN:O resultado deu 250 mg/dL, bem alto.', source: 'pt', translated: true });
  });

  it('removes a sentence the engine repeated', async () => {
    const { translator } = fakeTranslator(() => 'Thank you! Thank you!');
    const service = new TranslationService(translator);
    expect((await service.translate('Muito obrigado!', { target: 'en', authorLocale: 'pt' })).text).toBe('Thank you!');
  });

  it('translates shouted text in sentence case and shouts the translation back, keeping lowercase values', async () => {
    const { translator, calls } = fakeTranslator((text) =>
      text.replace('Eu quero remarcar, escreva para', 'I want to reschedule, write to'),
    );
    const service = new TranslationService(translator);
    const result = await service.translate('EU QUERO REMARCAR, ESCREVA PARA ana.souza@gmail.com', { target: 'en' });
    expect(calls[0]?.text).toBe('Eu quero remarcar, escreva para ⟦1⟧');
    expect(result).toEqual({ text: 'I WANT TO RESCHEDULE, WRITE TO ana.souza@gmail.com', source: 'pt', translated: true });
  });

  it('translates title case catalog names but keeps the place name', async () => {
    const outputs: Record<string, string> = {
      'Unidade São Lucas': 'Unity St. Luke',
      'Unidade Xavier': 'Xavier Unit',
      'Clínica Santa Maria': 'Santa Maria Clinic',
    };
    const { translator, calls } = fakeTranslator((text) => outputs[text] ?? text);
    const service = new TranslationService(translator);
    const options = { target: 'en', authorLocale: 'pt', titleCase: true } as const;

    expect((await service.translate('Unidade São Lucas', options)).text).toBe('São Lucas Unit');
    expect((await service.translate('Clínica Santa Maria', options)).text).toBe('Santa Maria Clinic');
    expect(calls.map(({ text }) => text)).toEqual(['Unidade São Lucas', 'Unidade Xavier', 'Clínica Santa Maria']);
  });

  it('translates a repeated word once and repeats it', async () => {
    const { translator, calls } = fakeTranslator((text) => (text === 'oi' ? 'Hi' : `?${text}`));
    const service = new TranslationService(translator);
    expect((await service.translate('Oi oi oi oi', { target: 'en', authorLocale: 'pt' })).text).toBe('Hi hi hi hi');
    expect(calls.map(({ text }) => text)).toEqual(['oi']);
  });

  it('keeps the original text when the engine is unavailable', async () => {
    const service = new TranslationService(noneTranslator);
    expect(await service.translate('Consulta cancelada pelo médico.', { target: 'en', authorLocale: 'pt' })).toEqual({
      text: 'Consulta cancelada pelo médico.',
      source: 'pt',
      translated: false,
    });
  });

  it('translates only the sentences of a mixed text that are not in the target language', async () => {
    const { translator, calls } = fakeTranslator((text) => `[${text}]`);
    const service = new TranslationService(translator);
    const text = 'Olá, preciso remarcar minha consulta de amanhã. I will be traveling for work next week.';
    const result = await service.translate(text, { target: 'en', authorLocale: 'pt' });
    expect(calls.map((call) => [call.from, call.to])).toEqual([['pt', 'en']]);
    expect(result.text.endsWith(' I will be traveling for work next week.')).toBe(true);
    expect(result.translated).toBe(true);
  });

  it('keeps line breaks between translated parts', async () => {
    const { translator, calls } = fakeTranslator((text) => `<${text}>`);
    const service = new TranslationService(translator);
    const result = await service.translate('Bom dia a todos.\nVamos atender normalmente amanhã.', {
      target: 'en',
      authorLocale: 'pt',
    });
    expect(calls).toHaveLength(2);
    expect(result.text).toBe('<Bom dia a todos.>\n<Vamos atender normalmente amanhã.>');
  });

  it('sends long texts in sentence batches', async () => {
    const { translator, calls } = fakeTranslator((text) => text.toUpperCase());
    const service = new TranslationService(translator);
    const sentence = 'Hoje voltei para conversar com a equipe sobre a semana. ';
    const long = sentence.repeat(30).trim();
    const result = await service.translate(long, { target: 'en', authorLocale: 'pt' });
    expect(calls.length).toBeGreaterThan(1);
    for (const call of calls) expect(call.text.length).toBeLessThanOrEqual(MAX_CHUNK_LENGTH);
    expect(result.text).toBe(long.toUpperCase());
  });

  it('translates documents longer than one piece in parts cut at paragraphs and joins them back', async () => {
    const { translator, calls } = fakeTranslator((text) => text.toUpperCase());
    const service = new TranslationService(translator);
    const paragraph = 'Hoje voltei para conversar com a equipe sobre a semana. '.repeat(40).trim();
    const report = `${paragraph}\n\n${paragraph}\n\n${paragraph}`;
    expect(report.length).toBeGreaterThan(MAX_TEXT_LENGTH);
    const result = await service.translate(report, { target: 'en', authorLocale: 'pt' });
    expect(result).toEqual({ text: report.toUpperCase(), source: 'pt', translated: true });
    for (const call of calls) expect(call.text.length).toBeLessThanOrEqual(MAX_CHUNK_LENGTH);
  });

  it('keeps the whole document in the original when one of its parts fails', async () => {
    const { translator } = fakeTranslator((text) => (text.includes('revisamos') ? null : text.toUpperCase()));
    const service = new TranslationService(translator);
    const first = 'Hoje voltei para conversar com a equipe sobre a semana. '.repeat(60).trim();
    const second = 'Depois revisamos os resultados com calma na clínica. '.repeat(60).trim();
    const report = `${first}\n\n${second}`;
    expect(report.length).toBeGreaterThan(MAX_TEXT_LENGTH);
    expect(await service.translate(report, { target: 'en', authorLocale: 'pt' })).toEqual({
      text: report,
      source: 'pt',
      translated: false,
    });
  });

  it('returns the original text when any part fails, never a half-translated text', async () => {
    const { translator } = fakeTranslator((text) => (text.includes('segunda') ? null : `EN:${text}`));
    const service = new TranslationService(translator);
    const text = 'A primeira parte está pronta.\nA segunda parte falhou.';
    expect(await service.translate(text, { target: 'en', authorLocale: 'pt' })).toEqual({
      text,
      source: 'pt',
      translated: false,
    });
  });

  it('gives up and keeps the original text when the deadline passes', async () => {
    const translator: Translator = {
      version: 'stuck',
      translate: () => new Promise<string | null>(() => undefined),
      close: () => Promise.resolve(),
    };
    const service = new TranslationService(translator, { deadlineMs: 30 });
    const started = performance.now();
    const result = await service.translate('Consulta remarcada para amanhã cedo.', { target: 'en', authorLocale: 'pt' });
    expect(result).toEqual({ text: 'Consulta remarcada para amanhã cedo.', source: 'pt', translated: false });
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it('skips texts with too many sentences', async () => {
    const { translator, calls } = fakeTranslator((text) => text.toUpperCase());
    const service = new TranslationService(translator);
    const text = 'Ok, vou sim. '.repeat(MAX_SENTENCES + 1).trim();
    expect((await service.translate(text, { target: 'en', authorLocale: 'pt' })).translated).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('checks the size before doing any work', async () => {
    const { translator, calls } = fakeTranslator((text) => text);
    const service = new TranslationService(translator);
    const result = await service.translate('1'.repeat(MAX_DOCUMENT_LENGTH + 1), { target: 'en', authorLocale: 'pt' });
    expect(result).toEqual({ text: '1'.repeat(MAX_DOCUMENT_LENGTH + 1), source: null, translated: false });
    expect(calls).toHaveLength(0);
  });

  it('caches translations per text, source, target, glossary and engine version', async () => {
    const { translator, calls } = fakeTranslator((text: string) => `EN:${text}`);
    const service = new TranslationService(translator);
    const options = { target: 'en' as const, authorLocale: 'pt' as const };
    await service.translate('Estou com febre e tosse seca há três dias.', options);
    const first = calls.length;
    await service.translate('Estou com febre e tosse seca há três dias.', options);
    expect(calls).toHaveLength(first);
    await service.translate('Estou com febre e tosse seca há três dias.', { ...options, glossary: new Glossary([]) });
    expect(calls.length).toBeGreaterThan(first);
  });

  it('closes the engine', async () => {
    const { translator, close } = fakeTranslator((text) => text);
    await new TranslationService(translator).close();
    expect(close).toHaveBeenCalled();
  });
});

describe.each(['golden', 'heldout'] as const)('TranslationService on the %s corpus with a copying engine', (name) => {
  const { translator } = fakeTranslator((text) => text);
  const service = new TranslationService(translator);
  const withTerms = loadCorpus(name).filter((item) => item.mustContain && item.language !== null);

  it('puts every glossary term and protected value in the output', async () => {
    const misses: string[] = [];
    for (const item of withTerms) {
      for (const [target, terms] of Object.entries(item.mustContain ?? {}) as [TranslationLanguage, string[]][]) {
        const result = await service.translate(item.text, {
          target,
          authorLocale: item.authorLocale,
          protectedTerms: item.protectedTerms,
        });
        for (const term of terms) {
          if (!containsTerm(result.text, term, target)) misses.push(`${item.id}->${target}: ${term} | ${result.text}`);
        }
      }
    }
    expect(withTerms.length).toBeGreaterThan(10);
    expect(misses, misses.join('\n')).toEqual([]);
  });
});
