import { describe, expect, it, vi } from 'vitest';
import { agreeBefore, inflectionOf } from '@/translation/agreement.js';
import { mask } from '@/translation/masking.js';
import {
  acceptsTarget,
  agreeWithForced,
  collapseRepetition,
  missingTerms,
  substituteUntranslated,
} from '@/translation/repair.js';

describe('missingTerms', () => {
  it('reports glossary terms whose accepted translations are all absent', () => {
    const source = 'Solicito hemograma e glicemia em jejum.';
    const missing = missingTerms(source, 'I request blood count and fasting glucose.', 'pt', 'en');
    expect(missing.map((hit) => source.slice(hit.start, hit.end))).toEqual(['hemograma']);
  });

  it('accepts inflected forms of single-word terms', () => {
    expect(acceptsTarget("I'm allergic to dipyrone.", ['allergy'])).toBe(true);
    expect(acceptsTarget('I have a cold.', ['allergy'])).toBe(false);
  });

  it('ignores glossary words that are part of a proper name', () => {
    expect(missingTerms('Fui à Clínica São Lucas.', 'I went to São Lucas.', 'pt', 'en')).toEqual([]);
  });
});

describe('substituteUntranslated', () => {
  it('replaces a term the engine copied untranslated', () => {
    const source = 'Estou tomando metformina.';
    const missing = missingTerms(source, 'I am taking metformina.', 'pt', 'en');
    expect(substituteUntranslated(source, 'I am taking metformina.', missing, 'en')).toEqual({
      text: 'I am taking metformin.',
      remaining: [],
    });
  });
});

describe('repair of a long text with many glossary hits', () => {
  const repeated = (words: string[], times: number) => Array.from({ length: times }, () => words.join(' ')).join(' ');

  it('does not normalize the whole text again for every hit', () => {
    const source = repeated(['febre', 'tosse'], 400);
    const output = repeated(['febre', 'cough'], 400);
    const normalize = vi.spyOn(String.prototype, 'normalize');

    const missing = missingTerms(source, output, 'pt', 'en');
    const repaired = substituteUntranslated(source, output, missing, 'en');
    const calls = normalize.mock.calls.length;
    normalize.mockRestore();

    expect(missing.length).toBeGreaterThan(0);
    expect(repaired.text).toContain('fever');
    expect(calls).toBeLessThan(50);
  });

  it('looks at no more than a bounded number of hits', () => {
    const source = repeated(['febre', 'tosse'], 400);

    expect(missingTerms(source, 'nothing useful here', 'pt', 'en').length).toBeLessThanOrEqual(100);
  });

  it('keeps accented text aligned while substituting several terms', () => {
    const source = 'Paciente com febre, tosse e dor de cabeça tomando metformina.';
    const output = 'Pâtient with febre, tosse and dor de cabeça taking metformina.';
    const missing = missingTerms(source, output, 'pt', 'en');
    const repaired = substituteUntranslated(source, output, missing, 'en');

    expect(repaired.text).toContain('fever');
    expect(repaired.text).toContain('Pâtient');
    expect(repaired.text).toContain('metformin');
    expect(repaired.text).not.toContain('metformina');
  });
});

describe('agreement', () => {
  it('guesses gender and number of Portuguese terms', () => {
    expect(inflectionOf('consulta', 'pt')).toEqual({ gender: 'f', plural: false });
    expect(inflectionOf('dor de cabeça', 'pt')).toEqual({ gender: 'f', plural: false });
    expect(inflectionOf('hemograma completo', 'pt')).toEqual({ gender: 'm', plural: false });
    expect(inflectionOf('triglicerídeos', 'pt')).toEqual({ gender: 'm', plural: true });
  });

  it('fixes the determiner right before an inserted term', () => {
    expect(agreeBefore('Preciso remarcar meu X.', 21, 'consulta', 'pt')).toBe('Preciso remarcar minha X.');
    expect(agreeBefore('O X estará fechado.', 2, 'clínica', 'pt')).toBe('A X estará fechado.');
    expect(agreeBefore('Vou a X amanhã.', 6, 'hemograma', 'pt')).toBe('Vou a X amanhã.');
  });

  it('applies the fix only to forced placeholders', () => {
    const text = 'Remarcar minha consulta e meu exame 12/05.';
    const start = text.indexOf('consulta');
    const masked = mask(text, { forced: [{ start, end: start + 8, value: 'consulta' }] });
    if (!masked) throw new Error('Expected a masked text');
    expect(agreeWithForced('Remarcar meu ⟦1⟧ e meu exame ⟦2⟧.', masked, 'pt')).toBe('Remarcar minha ⟦1⟧ e meu exame ⟦2⟧.');
  });
});

describe('collapseRepetition', () => {
  it('drops a repeated sentence when the source has a single sentence', () => {
    expect(collapseRepetition('Obrigado!', 'Thank you! Thank you!')).toBe('Thank you!');
    expect(collapseRepetition('Obrigado! Até logo.', 'Thank you! Thank you!')).toBe('Thank you! Thank you!');
    expect(collapseRepetition('Obrigado!', 'Thank you! See you.')).toBe('Thank you! See you.');
  });
});
