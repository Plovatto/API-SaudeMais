import { describe, expect, it } from 'vitest';
import {
  builtInEntries,
  builtInGlossary,
  builtInKey,
  glossary,
  mergeGlossary,
  type GlossaryEntry,
} from '@/translation/glossary/index.js';
import { translationLanguages } from '@/translation/languages.js';
import { mask, unmask } from '@/translation/masking.js';
import { normalizeForTranslation } from '@/translation/normalization.js';
import { protectedSpans, shoutLike, titleCaseNames } from '@/translation/protection.js';
import { repeatedWord } from '@/translation/repair.js';
import { joinSentences, splitSentences } from '@/translation/segments.js';
import { fold, isShouting, sentenceCase } from '@/translation/text.js';
import { loadCorpus } from '../scripts/translation-corpus.js';

const corpora = [...loadCorpus('golden'), ...loadCorpus('heldout')];

function protectedTexts(text: string, terms: string[] = []): string[] {
  return protectedSpans(text, terms).map((span) => text.slice(span.start, span.end));
}

describe('protectedSpans', () => {
  it('protects measurements, dates, times, codes, e-mails, URLs and brand medications', () => {
    expect(
      protectedTexts('Glicemia 126 mg/dL e PA 120/80 mmHg em 15/03/2026 às 14h30; TSH e HbA1c ok, Rivotril 2 mg.'),
    ).toEqual(['126 mg/dL', 'PA', '120/80 mmHg', '15/03/2026', '14h30', 'TSH', 'HbA1c', 'Rivotril', '2 mg']);
    expect(protectedTexts('Escreva para ana@example.com ou veja https://example.com/a?b=1.')).toEqual([
      'ana@example.com',
      'https://example.com/a?b=1',
    ]);
    expect(protectedTexts('CPF 123.456.789-00, fone (11) 91234-5678, febre de 38,5 °C às 9am')).toEqual([
      'CPF',
      '123.456.789-00',
      '(11) 91234-5678',
      '38,5 °C',
      '9am',
    ]);
  });

  it('leaves plain numbers, generic drug names and words with leading digits to the engine', () => {
    expect(protectedTexts('Tomar losartana 2x ao dia por 30 dias, dia 16, e dosar 25-hidroxivitamina D')).toEqual([]);
  });

  it('protects names given by the caller together with their title, ignoring case', () => {
    expect(protectedTexts('A dra. ana paula souza confirmou.', ['Ana Paula Souza'])).toEqual(['dra. ana paula souza']);
    expect(protectedTexts('Com a Dra. Ana Souza.', ['Ana Souza'])).toEqual(['Dra. Ana Souza']);
  });

  it('does not treat a shouted sentence as a list of codes', () => {
    expect(protectedTexts('NÃO VOU PODER IR NA CONSULTA')).toEqual([]);
  });
});

describe('shouted text', () => {
  it('recognizes mostly uppercase text and leaves acronyms and single shouted words alone', () => {
    expect(isShouting('EU QUERO REMARCAR A CONSULTA')).toBe(true);
    expect(isShouting('PRIMEIRA COISA QUE VERÃO SERÁ O MÉDICO: ana@x.com')).toBe(true);
    expect(isShouting('Exame de TSH e HbA1c')).toBe(false);
    expect(isShouting('URGENTE')).toBe(false);
  });

  it('writes shouted text in sentence case and shouts a translation back, keeping lowercase tokens', () => {
    expect(sentenceCase('NÃO SEI. EU QUERO O MÉDICO, ana@x.com')).toBe('Não sei. Eu quero o médico, ana@x.com');
    expect(shoutLike('ESCREVA PARA ana@x.com', 'Write to ana@x.com')).toBe('WRITE TO ana@x.com');
  });

  it('restores only protected values, never pieces of translated words', () => {
    expect(shoutLike('CONSULTA de ROTINA PARA O PACIENTE', 'Routine appointment with the department')).toBe(
      'ROUTINE APPOINTMENT WITH THE DEPARTMENT',
    );
    expect(shoutLike('LIGAR PARA joao@x.com HOJE', 'Call joao@x.com today; Joao@x.compiled')).toBe(
      'CALL joao@x.com TODAY; JOAO@X.COMPILED',
    );
  });
});

describe('repeatedWord', () => {
  it('only treats a text made of one repeated word as a repetition', () => {
    expect(repeatedWord('oi oi, oi!')?.expand('Hi')).toBe('hi hi, hi!');
    for (const text of ['casa a casa', 'dia a dia', 'mãe e mãe', 'oi oi o i oi']) expect(repeatedWord(text), text).toBeNull();
  });
});

describe('titleCaseNames', () => {
  it('keeps place names that start with a saint, title or district word', () => {
    expect(titleCaseNames('Unidade São Lucas')).toEqual(['São Lucas']);
    expect(titleCaseNames('Laboratório Dom Pedro II')).toEqual(['Dom Pedro II']);
    expect(titleCaseNames('Unidade Vila Mariana e Clínica Santa Maria da Serra')).toEqual([
      'Vila Mariana',
      'Santa Maria da Serra',
    ]);
    expect(titleCaseNames('Unidade Central')).toEqual([]);
    expect(titleCaseNames('Medicina Esportiva')).toEqual([]);
  });
});

describe('splitSentences', () => {
  it('splits on sentence punctuation and line breaks and joins back losslessly', () => {
    const text = 'Olá, Dr. Silva. Preciso remarcar!\nI will be traveling.  Obrigado?';
    const sentences = splitSentences(text);
    expect(sentences.map((sentence) => sentence.text)).toEqual([
      'Olá, Dr. Silva.',
      'Preciso remarcar!',
      'I will be traveling.',
      'Obrigado?',
    ]);
    expect(joinSentences(sentences)).toBe(text);
  });

  it('keeps decimals and initials inside a sentence', () => {
    expect(splitSentences('Peso 72.5 kg, conforme J. Souza.').map((sentence) => sentence.text)).toEqual([
      'Peso 72.5 kg, conforme J. Souza.',
    ]);
  });

  it('matches every labeled segment of the mixed texts', () => {
    for (const item of corpora.filter((entry) => entry.segments)) {
      const sentences = splitSentences(item.text).map((sentence) => sentence.text.trim());
      const expected = item.segments?.map((segment) => segment.text.trim());
      expect(sentences, item.id).toEqual(expected);
      expect(joinSentences(splitSentences(item.text)), item.id).toBe(item.text);
    }
  });
});

describe('normalizeForTranslation', () => {
  it('expands Portuguese texting abbreviations and restores accents', () => {
    expect(normalizeForTranslation('vc pode ir hj? nao, pq tenho exame d sangue', 'pt')).toBe(
      'você pode ir hoje? não, porque tenho exame de sangue',
    );
    expect(normalizeForTranslation('Nao vou p/ consulta, medico atrasado', 'pt')).toBe(
      'Não vou para consulta, médico atrasado',
    );
    expect(normalizeForTranslation('msm assim tô com febre, blz?', 'pt')).toBe('mesmo assim estou com febre, tudo bem?');
  });

  it('never expands uppercase clinical acronyms', () => {
    expect(normalizeForTranslation('Histórico de TB e TA 12/8, MT', 'pt')).toBe('Histórico de TB e TA 12/8, MT');
    expect(normalizeForTranslation('IM injection and DOC note', 'en')).toBe('IM injection and DOC note');
    expect(normalizeForTranslation('Tb vou, Vc vem?', 'pt')).toBe('Também vou, Você vem?');
  });

  it('uses the context for words that are only ambiguous without accents', () => {
    expect(normalizeForTranslation('to com dor e to bem cansada', 'pt')).toBe('estou com dor e estou bem cansada');
    expect(normalizeForTranslation('vou de carro to the clinic', 'pt')).toBe('vou de carro to the clinic');
    expect(normalizeForTranslation('A clinica estara fechada em marco, no dia 3 de marco', 'pt')).toBe(
      'A clínica estará fechada em março, no dia 3 de março',
    );
    expect(normalizeForTranslation('o marco da cidade', 'pt')).toBe('o marco da cidade');
  });

  it('restores common Portuguese and Spanish endings', () => {
    expect(normalizeForTranslation('licenca, informacoes, avaliacao, pressao, urgencia, possivel, Joao', 'pt')).toBe(
      'licença, informações, avaliação, pressão, urgência, possível, Joao',
    );
    expect(normalizeForTranslation('la evaluacion y la presion', 'es')).toBe('la evaluación y la presión');
  });

  it('expands medical abbreviations only when written as such', () => {
    expect(normalizeForTranslation('Paciente com HAS e DM2', 'pt')).toBe(
      'Paciente com hipertensão arterial e diabetes mellitus tipo 2',
    );
    expect(normalizeForTranslation('She has a fever', 'en')).toBe('She has a fever');
  });

  it('keeps letter names such as vitamin D', () => {
    expect(normalizeForTranslation('vitamina D baixa e vitamina d alta, exame d urina', 'pt')).toBe(
      'vitamina D baixa e vitamina d alta, exame de urina',
    );
  });

  it('gives elliptical first person negations after a comma their subject so the verb is not dropped', () => {
    expect(normalizeForTranslation('Não sei, não quero', 'pt')).toBe('Não sei, eu não quero');
    expect(normalizeForTranslation('Obrigado; não posso.', 'pt')).toBe('Obrigado; eu não posso.');
    expect(normalizeForTranslation('Não sabemos, não queremos!', 'pt')).toBe('Não sabemos, nós não queremos!');
    expect(normalizeForTranslation('Não sei, não quero ir', 'pt')).toBe('Não sei, não quero ir');
    expect(normalizeForTranslation('Ele sabe, não quer', 'pt')).toBe('Ele sabe, não quer');
  });

  it('expands Spanish and English abbreviations', () => {
    expect(normalizeForTranslation('xq cancelaron la cita? tb tengo analisis', 'es')).toBe(
      'porque cancelaron la cita? también tengo análisis',
    );
    expect(normalizeForTranslation('pls confirm my appt tmrw, thx', 'en')).toBe(
      'please confirm my appointment tomorrow, thanks',
    );
  });
});

describe('glossary', () => {
  it('has at least 120 entries with every language filled', () => {
    expect(glossary.length).toBeGreaterThanOrEqual(120);
    for (const entry of glossary) for (const language of translationLanguages) expect(entry[language][0].length).toBeGreaterThan(0);
  });

  it('never maps one source variant to two different entries', () => {
    for (const language of translationLanguages) {
      const seen = new Map<string, string>();
      for (const entry of glossary) {
        for (const variant of entry[language]) {
          const key = fold(variant);
          expect(seen.get(key) ?? entry[language][0], `${language}:${variant}`).toBe(entry[language][0]);
          seen.set(key, entry[language][0]);
        }
      }
    }
  });

  it('matches variants ignoring case and accents, preferring the longest', () => {
    const text = 'Hemograma completo e glicemia em jejum; pressao alta.';
    const found = builtInGlossary.matches(text, 'pt').map((match) => [text.slice(match.start, match.end), match.entry.en[0]]);
    expect(found).toEqual(
      expect.arrayContaining([
        ['Hemograma completo', 'complete blood count'],
        ['glicemia em jejum', 'fasting blood glucose'],
        ['pressao alta', 'high blood pressure'],
      ]),
    );
  });
});

describe('mask and unmask', () => {
  it('round-trips every corpus text unchanged when nothing is translated', () => {
    for (const item of corpora) {
      const masked = mask(item.text, { protectedTerms: ['Ana Paula Souza'] });
      expect(masked, item.id).not.toBeNull();
      if (masked) expect(unmask(masked.text, masked), item.id).toBe(item.text);
    }
  });

  it('puts forced replacements in place of the given ranges', () => {
    const text = 'Preciso de um hemograma.';
    const start = text.indexOf('hemograma');
    const masked = mask(text, { forced: [{ start, end: start + 9, value: 'complete blood count' }] });
    expect(masked?.text).toBe('Preciso de um ⟦1⟧.');
    expect(masked?.slots[0]).toEqual({ placeholder: '⟦1⟧', value: 'complete blood count', forced: true });
    expect(masked && unmask('I need a ⟦1⟧.', masked)).toBe('I need a complete blood count.');
  });

  it('localizes the preposition of times and the article of protected names', () => {
    const masked = mask('Exame dia 16 às 8h com a Dra. Ana Souza.', {
      protectedTerms: ['Ana Souza'],
      languages: { source: 'pt', target: 'en' },
    });
    expect(masked?.text).toBe('Exame dia 16 ⟦1⟧ com ⟦2⟧.');
    expect(masked && unmask('Exam on the 16th ⟦1⟧ with ⟦2⟧.', masked)).toBe('Exam on the 16th at 8h with Dra. Ana Souza.');
    const spanish = mask('Cita a las 10:30 con la Dra. Marta Gómez.', {
      protectedTerms: ['Marta Gómez'],
      languages: { source: 'es', target: 'pt' },
    });
    expect(spanish && unmask(spanish.text, spanish)).toBe('Cita às 10:30 con a Dra. Marta Gómez.');
  });

  it('keeps the Portuguese preposition "a" before a name without title out of the mask', () => {
    const masked = mask('Falei a Maria Souza ontem.', {
      protectedTerms: ['Maria Souza'],
      languages: { source: 'pt', target: 'es' },
    });
    expect(masked?.text).toBe('Falei a ⟦1⟧ ontem.');
    expect(masked?.slots[0]?.value).toBe('Maria Souza');
  });

  it('rejects translations that lose, repeat or invent placeholders', () => {
    const masked = mask('TSH em 2,5 mUI/L');
    if (!masked) throw new Error('Expected a masked text');
    expect(unmask('TSH at', masked)).toBeNull();
    expect(unmask('⟦1⟧ at ⟦2⟧ ⟦2⟧', masked)).toBeNull();
    expect(unmask('⟦1⟧ at ⟦2⟧ ⟦3⟧', masked)).toBeNull();
    expect(unmask('⟦ 1 ⟧ at ⟦2⟧', masked)).toBe('TSH at 2,5 mUI/L');
  });

  it('separates placeholders the engine glued together', () => {
    const masked = mask('Resultado: TSH 2,5');
    if (!masked) throw new Error('Expected a masked text');
    expect(unmask('Result: ⟦1⟧⟦2⟧', masked)).toBe('Result: TSH 2,5');
  });

  it('refuses to mask text that already contains placeholder brackets', () => {
    expect(mask('valor ⟦1⟧')).toBeNull();
  });
});

describe('merged glossary', () => {
  const tinnitus: GlossaryEntry = { pt: ['zumbido'], en: ['tinnitus'], es: ['acúfeno'] };
  const custom = (terms: GlossaryEntry) => ({ builtInKey: null, active: true, terms });
  const englishOf = (merged: ReturnType<typeof mergeGlossary>, text: string) =>
    merged.matches(text, 'pt').map((match) => match.entry.en[0]);

  it('gives every built-in entry a unique key', () => {
    expect(builtInEntries.size).toBe(glossary.length);
    expect(builtInKey(glossary.find((entry) => entry.pt[0] === 'dor de cabeça') as GlossaryEntry)).toBe('dor-de-cabeca');
  });

  it('keeps the built-in glossary when there are no administrator entries', () => {
    expect(mergeGlossary([]).version).toBe(builtInGlossary.version);
  });

  it('adds custom entries and lets their terms win over a built-in one', () => {
    const merged = mergeGlossary([
      custom(tinnitus),
      custom({ pt: ['enxaqueca'], en: ['migraine headache'], es: ['migraña'] }),
    ]);
    expect(englishOf(merged, 'zumbido e enxaqueca')).toEqual(['tinnitus', 'migraine headache']);
    expect(englishOf(builtInGlossary, 'zumbido e enxaqueca')).toEqual(['migraine']);
  });

  it('replaces a built-in entry with an active override and drops it with an inactive one', () => {
    const replaced = mergeGlossary([
      { builtInKey: 'dor-de-cabeca', active: true, terms: { pt: ['dor de cabeça'], en: ['head pain'], es: ['dolor de cabeza'] } },
    ]);
    const disabled = mergeGlossary([{ builtInKey: 'dor-de-cabeca', active: false, terms: null }]);
    expect(englishOf(replaced, 'dor de cabeça e cefaleia')).toEqual(['head pain']);
    expect(englishOf(disabled, 'dor de cabeça e cefaleia')).toEqual([]);
    expect(disabled.entries).toHaveLength(glossary.length - 1);
  });

  it('ignores inactive custom entries and overrides of keys that no longer exist', () => {
    const merged = mergeGlossary([
      { builtInKey: null, active: false, terms: tinnitus },
      { builtInKey: 'termo-removido', active: true, terms: tinnitus },
    ]);
    expect(merged.version).toBe(builtInGlossary.version);
  });

  it('changes the digest of a text only when an entry it uses changes', () => {
    const merged = mergeGlossary([custom(tinnitus)]);
    expect(merged.digestFor('Consulta marcada para amanhã.')).toBe(builtInGlossary.digestFor('Consulta marcada para amanhã.'));
    expect(merged.digestFor('Tenho zumbido.')).not.toBe(builtInGlossary.digestFor('Tenho zumbido.'));
    const disabled = mergeGlossary([{ builtInKey: 'dor-de-cabeca', active: false, terms: null }]);
    expect(disabled.digestFor('Estou com dor de cabeça.')).not.toBe(builtInGlossary.digestFor('Estou com dor de cabeça.'));
    expect(mergeGlossary([custom(tinnitus)]).digestFor('Tenho zumbido.')).toBe(merged.digestFor('Tenho zumbido.'));
  });

  it('counts terms that only appear after normalization in the digest', () => {
    const disabled = mergeGlossary([{ builtInKey: 'pressao-alta', active: false, terms: null }]);
    const raw = builtInGlossary.matches('Paciente com HAS.', 'pt').map((match) => match.entry.en[0]);
    expect(raw).not.toContain('high blood pressure');
    expect(disabled.digestFor('Paciente com HAS.')).not.toBe(builtInGlossary.digestFor('Paciente com HAS.'));
  });
});
