import { describe, expect, it } from 'vitest';
import { knownItem } from '@/modules/exam-results/exam-results.glossary.js';
import { printable } from '@/lib/pdf.js';
import { flagAgainstRange, formatReferenceRange, parseReferenceRange } from '@/modules/exam-results/reference-range.js';

describe('parseReferenceRange', () => {
  it.each([
    ['12,0 a 16,0', { low: 12, high: 16 }],
    ['4.0 - 5.2', { low: 4, high: 5.2 }],
    ['70–99', { low: 70, high: 99 }],
    ['150.000 a 450.000', { low: 150000, high: 450000 }],
    ['4.000 até 11.000', { low: 4000, high: 11000 }],
    ['1.234,5 a 2.000,75', { low: 1234.5, high: 2000.75 }],
    ['-2 a 2', { low: -2, high: 2 }],
    ['  0 A 5 ', { low: 0, high: 5 }],
    ['0.500 a 1.200', { low: 0.5, high: 1.2 }],
    ['0,60 a 1,30', { low: 0.6, high: 1.3 }],
    ['1.5 a 2.000', { low: 1.5, high: 2 }],
    ['150,000 to 450,000', { low: 150000, high: 450000 }],
    ['1,234.5 - 2,000.75', { low: 1234.5, high: 2000.75 }],
    ['12.0 to 16.0', { low: 12, high: 16 }],
    ['0,500 a 1,200', { low: 0.5, high: 1.2 }],
    ['10 até 20', { low: 10, high: 20 }],
  ])('reads %s', (text, range) => {
    expect(parseReferenceRange(text)).toEqual(range);
  });

  it.each([
    null,
    '',
    'Negativo',
    '< 200',
    'inferior a 5,7',
    'Até 99',
    '16 a 12',
    '5 a 5',
    '12 a 16 mg/dL',
  ])(
    'gives no range for %s',
    (text) => {
      expect(parseReferenceRange(text)).toBeNull();
    },
  );
});

describe('printable', () => {
  it('keeps portuguese text and swaps what the pdf font cannot draw', () => {
    expect(printable('Hemácias ≤ 5,2 10⁶/μL · Ação — ok')).toBe('Hemácias <= 5,2 10^6/µL · Ação — ok');
    expect(printable('γ-GT ✓')).toBe('?-GT ?');
  });
});

describe('knownItem', () => {
  it('explains known items ignoring accents, case and spaces', () => {
    expect(knownItem('  HEMATOCRITO ', 'pt')?.about).toBe(knownItem('Hematócrito', 'pt')?.about);
    expect(knownItem('Glicose  em jejum', 'pt')?.about).toMatch(/açúcar/);
  });

  it('keeps the name in the request language and labels the other language from the dictionary', () => {
    expect(knownItem('Hemoglobina', 'pt')).toMatchObject({ name: 'Hemoglobina' });
    expect(knownItem('Hemoglobina', 'en')).toEqual({
      name: 'Hemoglobin',
      about: expect.stringMatching(/carries oxygen/) as unknown,
    });
    expect(knownItem('fasting glucose', 'pt')?.name).toBe('Glicose em jejum');
    expect(knownItem('Fasting Glucose', 'en')?.name).toBe('Fasting Glucose');
  });

  it('has no explanation for unknown items', () => {
    expect(knownItem('Item desconhecido', 'pt')).toBeNull();
  });
});

describe('formatReferenceRange', () => {
  it('writes numeric ranges with the separators and words of the request language', () => {
    expect(formatReferenceRange('12,0 a 16,0', 'en')).toBe('12.0 to 16.0');
    expect(formatReferenceRange('12.0 to 16.0', 'pt')).toBe('12,0 a 16,0');
    expect(formatReferenceRange('150.000 a 450.000', 'en')).toBe('150,000 to 450,000');
    expect(formatReferenceRange('150,000 to 450,000', 'pt')).toBe('150.000 a 450.000');
    expect(formatReferenceRange('150,000 to 450,000', 'en')).toBe('150,000 to 450,000');
    expect(formatReferenceRange('0,500 a 1,200', 'en')).toBe('0.500 to 1.200');
    expect(formatReferenceRange('4,0 - 5,6', 'pt')).toBe('4,0 a 5,6');
  });

  it('formats bounds and comparisons', () => {
    expect(formatReferenceRange('até 5,7', 'en')).toBe('up to 5.7');
    expect(formatReferenceRange('acima de 40', 'en')).toBe('above 40');
    expect(formatReferenceRange('Below 1.5', 'pt')).toBe('abaixo de 1,5');
    expect(formatReferenceRange('up to 10,000', 'pt')).toBe('até 10.000');
    expect(formatReferenceRange('até 10,000', 'en')).toBe('up to 10.000');
    expect(formatReferenceRange('<200', 'en')).toBe('< 200');
  });

  it('keeps anything else as it came', () => {
    expect(formatReferenceRange('Não reagente', 'en')).toBe('Não reagente');
    expect(formatReferenceRange(null, 'en')).toBeNull();
  });
});

describe('flagAgainstRange', () => {
  const item = (value: number | string, flag: 'normal' | 'low' | 'high' | 'critical', referenceRange: string | null = '12,0 a 16,0') => ({
    name: 'Hemoglobina',
    value,
    unit: null,
    referenceRange,
    flag,
  });

  it.each([
    [13.8, 'high', 'normal'],
    [9.1, 'normal', 'low'],
    [18, 'low', 'high'],
    [12, 'low', 'normal'],
    [16, 'high', 'normal'],
    [5, 'critical', 'critical'],
    [14, 'critical', 'normal'],
  ] as const)('flags %s sent as %s as %s', (value, sent, expected) => {
    expect(flagAgainstRange(item(value, sent)).flag).toBe(expected);
  });

  it.each([
    ['text values', item('Ausentes', 'low')],
    ['a missing range', item(9.1, 'high', null)],
    ['a range that is not numeric', item(9.1, 'high', 'Negativo')],
    ['a one sided range', item(9.1, 'high', 'até 5,0')],
  ])('keeps the sender flag for %s', (_name, original) => {
    expect(flagAgainstRange(original)).toBe(original);
  });
});
