import type { MailCopy } from '../../mail/compose.js';
import type { Localized, Message } from '../../lib/messages.js';

export const invalidVerificationToken: { code: string; message: Message } = {
  code: 'INVALID_VERIFICATION_TOKEN',
  message: {
    pt: 'Este link de confirmação é inválido ou já venceu.',
    en: 'This confirmation link is invalid or has expired.',
  },
};

export const invalidRequestKey: Message = {
  pt: 'Pedido de cadastro inválido.',
  en: 'Invalid sign-up request.',
};

export const confirmationMailCopy = (hours: number): Localized<MailCopy> => ({
  pt: {
    subject: 'Confirme seu e-mail no Saúde+',
    heading: 'Confirme seu e-mail',
    paragraphs: [
      'Recebemos um pedido para criar uma conta no Saúde+ com este e-mail.',
      `Se foi você, abra o link abaixo em até ${hours} horas para confirmar o e-mail e entrar.`,
    ],
    label: 'Confirmar meu e-mail',
    footer: 'Se você não pediu esta conta, não abra o link. Basta ignorar este e-mail: nenhuma conta é criada sem a confirmação.',
  },
  en: {
    subject: 'Confirm your e-mail on Saúde+',
    heading: 'Confirm your e-mail',
    paragraphs: [
      'We received a request to create a Saúde+ account with this e-mail.',
      `If it was you, open the link below within ${hours} hours to confirm the e-mail and sign in.`,
    ],
    label: 'Confirm my e-mail',
    footer: "If you didn't ask for this account, don't open the link. Just ignore this e-mail: no account is created without the confirmation.",
  },
});

export const accountExistsMailCopy = (forgotPasswordUrl: string): Localized<MailCopy> => ({
  pt: {
    subject: 'Você já tem conta no Saúde+',
    heading: 'Você já tem conta',
    paragraphs: [
      'Recebemos um pedido para criar uma conta no Saúde+ com este e-mail, mas ele já tem conta.',
      'Para entrar, use a sua senha no link abaixo.',
      `Se esqueceu a senha, peça um link para criar uma nova em ${forgotPasswordUrl}. Se a conta estiver desativada, fale com a equipe da clínica.`,
    ],
    label: 'Entrar no Saúde+',
    footer: 'Se não foi você, ignore este e-mail. Sua conta e sua senha continuam as mesmas.',
  },
  en: {
    subject: 'You already have a Saúde+ account',
    heading: 'You already have an account',
    paragraphs: [
      'We received a request to create a Saúde+ account with this e-mail, but it already has one.',
      'To sign in, use your password at the link below.',
      `If you forgot your password, ask for a link to create a new one at ${forgotPasswordUrl}. If the account is deactivated, contact the clinic team.`,
    ],
    label: 'Sign in to Saúde+',
    footer: "If it wasn't you, ignore this e-mail. Your account and password stay the same.",
  },
});
