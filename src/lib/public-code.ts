import { randomInt } from 'node:crypto';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const SYMBOLS = '[0-9A-HJKMNP-TV-Z]';

export const SHORT_CODE_LENGTH = 6;
export const LONG_CODE_LENGTH = 10;

export const publicCodePattern = (prefix: string, lengths: readonly number[] = [SHORT_CODE_LENGTH]) =>
  `^${prefix}-(?:${lengths.map((length) => `${SYMBOLS}{${length}}`).join('|')})$`;

export const isShortPublicCode = (prefix: string, code: string) =>
  code.length === prefix.length + 1 + SHORT_CODE_LENGTH;

export function newPublicCode(prefix: string, length = SHORT_CODE_LENGTH): string {
  return `${prefix}-${Array.from({ length }, () => ALPHABET.charAt(randomInt(ALPHABET.length))).join('')}`;
}
