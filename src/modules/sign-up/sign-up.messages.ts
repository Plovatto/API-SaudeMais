import type { Message } from '../../lib/messages.js';

export const invalidVerificationToken: { code: string; message: Message } = {
  code: 'INVALID_VERIFICATION_TOKEN',
  message: {
    pt: 'Este link de confirmação é inválido ou já venceu.',
    en: 'This confirmation link is invalid or has expired.',
  },
};
