export const CPF_LENGTH = 11;

export function cpfDigits(value: string): string {
  return value.replace(/\D/g, '');
}

function checkDigit(digits: string, length: number): number {
  let sum = 0;
  for (let index = 0; index < length; index += 1) sum += Number(digits[index]) * (length + 1 - index);
  const rest = (sum * 10) % 11;
  return rest === 10 ? 0 : rest;
}

export function withCheckDigits(base: string): string {
  const first = `${base}${checkDigit(base, 9)}`;
  return `${first}${checkDigit(first, 10)}`;
}

export function isValidCpf(digits: string): boolean {
  if (!/^[0-9]{11}$/.test(digits) || /^(\d)\1{10}$/.test(digits)) return false;
  return withCheckDigits(digits.slice(0, 9)) === digits;
}

export function formatCpf(digits: string): string {
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
}

export function maskCpf(digits: string): string {
  return `***.${digits.slice(3, 6)}.${digits.slice(6, 9)}-**`;
}

export function maskedCpfOrNull(digits: string | null): string | null {
  return digits === null ? null : maskCpf(digits);
}
