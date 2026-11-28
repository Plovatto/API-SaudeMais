import { composeMail } from '../../mail/compose.js';
import type { MailMessage } from '../../mail/index.js';

export function confirmationEmail(to: string, link: string, hours: number): MailMessage {
  return composeMail({
    to,
    subject: 'Confirme seu e-mail no Saúde+',
    heading: 'Confirme seu e-mail',
    paragraphs: [
      'Recebemos um pedido para criar uma conta no Saúde+ com este e-mail.',
      `Se foi você, abra o link abaixo em até ${hours} horas para confirmar o e-mail e entrar.`,
    ],
    link: { href: link, label: 'Confirmar meu e-mail' },
    footer: 'Se você não pediu esta conta, não abra o link. Basta ignorar este e-mail: nenhuma conta é criada sem a confirmação.',
  });
}

export function accountExistsEmail(to: string, loginUrl: string, forgotPasswordUrl: string): MailMessage {
  return composeMail({
    to,
    subject: 'Você já tem conta no Saúde+',
    heading: 'Você já tem conta',
    paragraphs: [
      'Recebemos um pedido para criar uma conta no Saúde+ com este e-mail, mas ele já tem conta.',
      'Para entrar, use a sua senha no link abaixo.',
      `Se esqueceu a senha, peça um link para criar uma nova em ${forgotPasswordUrl}. Se a conta estiver desativada, fale com a equipe da clínica.`,
    ],
    link: { href: loginUrl, label: 'Entrar no Saúde+' },
    footer: 'Se não foi você, ignore este e-mail. Sua conta e sua senha continuam as mesmas.',
  });
}
