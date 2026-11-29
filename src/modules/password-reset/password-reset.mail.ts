import { localizedMail } from '../../mail/compose.js';
import type { MailMessage } from '../../mail/index.js';
import type { Locale } from '../../lib/locale.js';
import { resetMailCopy, welcomeMailCopy } from './password-reset.messages.js';

export function resetEmail(to: string, link: string, minutes: number, locale: Locale): MailMessage {
  return localizedMail(to, locale, resetMailCopy(minutes), link);
}

export function welcomeEmail(to: string, link: string, hours: number, locale: Locale): MailMessage {
  return localizedMail(to, locale, welcomeMailCopy(hours), link);
}
