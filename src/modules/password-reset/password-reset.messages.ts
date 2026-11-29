import type { MailCopy } from '../../mail/compose.js';
import type { Localized } from '../../lib/messages.js';

export const resetMailCopy = (minutes: number): Localized<MailCopy> => ({
  pt: {
    subject: 'Redefinição de senha do Saúde+',
    heading: 'Redefina sua senha',
    paragraphs: [
      'Recebemos um pedido para redefinir a senha da sua conta no Saúde+.',
      `Abra o link abaixo em até ${minutes} minutos para criar uma nova senha.`,
    ],
    label: 'Redefinir minha senha',
    footer: 'Se você não pediu, ignore este e-mail. Sua senha continua a mesma.',
  },
  en: {
    subject: 'Reset your Saúde+ password',
    heading: 'Reset your password',
    paragraphs: [
      'We received a request to reset the password of your Saúde+ account.',
      `Open the link below within ${minutes} minutes to create a new password.`,
    ],
    label: 'Reset my password',
    footer: "If you didn't ask for this, ignore this e-mail. Your password stays the same.",
  },
});

export const welcomeMailCopy = (hours: number): Localized<MailCopy> => ({
  pt: {
    subject: 'Sua conta no Saúde+ foi criada',
    heading: 'Sua conta está pronta',
    paragraphs: [
      'Sua conta no Saúde+ foi criada pela equipe da clínica com este e-mail.',
      `Abra o link abaixo em até ${hours} horas para criar sua senha e entrar.`,
    ],
    label: 'Criar minha senha',
    footer: 'Se o link vencer, toque em "Esqueceu a senha?" na tela de entrada para receber outro.',
  },
  en: {
    subject: 'Your Saúde+ account was created',
    heading: 'Your account is ready',
    paragraphs: [
      'The clinic team created your Saúde+ account with this e-mail.',
      `Open the link below within ${hours} hours to create your password and sign in.`,
    ],
    label: 'Create my password',
    footer: 'If the link expires, tap "Forgot password" on the sign-in screen to get a new one.',
  },
});
