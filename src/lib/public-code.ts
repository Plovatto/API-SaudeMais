import { randomInt } from 'node:crypto';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_LENGTH = 6;

export const publicCodePattern = (prefix: string) => `^${prefix}-[0-9A-HJKMNP-TV-Z]{${CODE_LENGTH}}$`;

export function newPublicCode(prefix: string): string {
  return `${prefix}-${Array.from({ length: CODE_LENGTH }, () => ALPHABET.charAt(randomInt(ALPHABET.length))).join('')}`;
}
