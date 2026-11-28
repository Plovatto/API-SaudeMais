import { composeMail } from '../../mail/compose.js';
import type { MailMessage } from '../../mail/index.js';

export function verificationEmail(to: string, link: string, hours: number): MailMessage {
  return composeMail({
    to,
    subject: 'Confirme seu e-mail no Saúde+',
    heading: 'Confirme seu e-mail',
    paragraphs: [
      'Recebemos o cadastro de uma conta no Saúde+ com este e-mail.',
      `Abra o link abaixo em até ${hours} horas para confirmar que o e-mail é seu e entrar.`,
    ],
    link: { href: link, label: 'Confirmar meu e-mail' },
    footer: 'Se você não fez esse cadastro, ignore este e-mail. Sem a confirmação, a conta não é ativada.',
  });
}

function accountNotice(to: string, details: string[], link: { href: string; label: string }): MailMessage {
  return composeMail({
    to,
    subject: 'Você já tem conta no Saúde+',
    heading: 'Você já tem conta',
    paragraphs: ['Alguém tentou criar uma conta no Saúde+ com este e-mail, mas ele já tem conta.', ...details],
    link,
    footer: 'Se não foi você, ignore este e-mail. Sua conta e sua senha continuam as mesmas.',
  });
}

export function accountExistsEmail(to: string, resetLink: string, loginUrl: string, minutes: number): MailMessage {
  return accountNotice(
    to,
    [
      `Para entrar, use sua senha em ${loginUrl}.`,
      `Se esqueceu a senha, abra o link abaixo em até ${minutes} minutos para criar uma nova.`,
    ],
    { href: resetLink, label: 'Criar uma nova senha' },
  );
}

export function inactiveAccountEmail(to: string, loginUrl: string): MailMessage {
  return accountNotice(to, ['Essa conta está desativada. Para voltar a usá-la, fale com a equipe da clínica.'], {
    href: loginUrl,
    label: 'Ir para a entrada',
  });
}
