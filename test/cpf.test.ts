import { describe, expect, it } from 'vitest';
import { cpfDigits, formatCpf, isValidCpf, maskCpf, maskedCpfOrNull } from '@/lib/cpf.js';

describe('cpf', () => {
  it('keeps only the digits', () => {
    expect(cpfDigits(' 529.982.247-25 ')).toBe('52998224725');
  });

  it.each(['52998224725', '11144477735', '12345678909'])('accepts the valid CPF %s', (cpf) => {
    expect(isValidCpf(cpf)).toBe(true);
  });

  it.each([
    ['wrong first check digit', '52998224715'],
    ['wrong second check digit', '52998224724'],
    ['repeated digits', '11111111111'],
    ['zeros', '00000000000'],
    ['too short', '5299822472'],
    ['too long', '529982247250'],
    ['non digits', '5299822472a'],
    ['formatted', '529.982.247-25'],
  ])('refuses %s', (_case, cpf) => {
    expect(isValidCpf(cpf)).toBe(false);
  });

  it('formats and masks', () => {
    expect(formatCpf('52998224725')).toBe('529.982.247-25');
    expect(maskCpf('52998224725')).toBe('***.982.247-**');
    expect(maskedCpfOrNull(null)).toBeNull();
    expect(maskedCpfOrNull('52998224725')).toBe('***.982.247-**');
  });
});
