import { localizedMail } from '../../mail/compose.js';
import type { MailMessage } from '../../mail/index.js';
import type { Locale } from '../../lib/locale.js';
import { accountExistsMailCopy, confirmationMailCopy } from './sign-up.messages.js';

export function confirmationEmail(to: string, link: string, hours: number, locale: Locale): MailMessage {
  return localizedMail(to, locale, confirmationMailCopy(hours), link);
}

export function accountExistsEmail(to: string, loginUrl: string, forgotPasswordUrl: string, locale: Locale): MailMessage {
  return localizedMail(to, locale, accountExistsMailCopy(forgotPasswordUrl), loginUrl);
}
