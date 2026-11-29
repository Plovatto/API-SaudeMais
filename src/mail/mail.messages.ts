import type { Message } from '../lib/messages.js';

export const mailLayout = {
  tagline: { pt: 'Sua saúde, seus horários, em um só lugar.', en: 'Your health, your schedule, all in one place.' },
  copyLink: { pt: 'O botão não abriu? Copie o link abaixo.', en: 'Button not working? Copy the link below.' },
  privacy: { pt: 'Política de privacidade', en: 'Privacy policy' },
  terms: { pt: 'Termos de uso', en: 'Terms of use' },
  automatic: {
    pt: 'Esta é uma mensagem automática. Não responda a este e-mail.',
    en: 'This is an automated message. Please do not reply to this e-mail.',
  },
} satisfies Record<string, Message>;
