import '../docs/zod-extend.js';
import { z } from 'zod';
import { localized, type Message } from './messages.js';

export const joinTexts = (...texts: (string | null | undefined)[]) => texts.filter(Boolean).join('\n');

const lineControls = new Set(['\n', '\r', '\t']);

function hasControlCharacter(value: string, multiline = false): boolean {
  return [...value].some((character) => {
    if (multiline && lineControls.has(character)) return false;
    const code = character.codePointAt(0) ?? 0;
    return code < 32 || code === 127;
  });
}

export function boundedText(label: Message, min: number, max: number, { multiline = false } = {}) {
  return z
    .string()
    .trim()
    .refine(
      (value) => !hasControlCharacter(value, multiline),
      localized({
        pt: `${label.pt} não pode ter caracteres de controle.`,
        en: `${label.en} cannot contain control characters.`,
      }),
    )
    .refine(
      (value) => [...value].length >= min && [...value].length <= max,
      localized({
        pt: `${label.pt} precisa ter entre ${min} e ${max} caracteres.`,
        en: `${label.en} must have between ${min} and ${max} characters.`,
      }),
    )
    .openapi({ maxLength: max });
}
