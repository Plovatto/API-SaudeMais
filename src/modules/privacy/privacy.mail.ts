import type { Locale } from '../../lib/locale.js';
import { translate } from '../../lib/messages.js';
import { localizedMail } from '../../mail/compose.js';
import type { MailMessage } from '../../mail/index.js';
import { farewellMailCopy, privacyPolicyPath } from './privacy.messages.js';

export function farewellEmail(to: string, appUrl: string, locale: Locale): MailMessage {
  return localizedMail(to, locale, farewellMailCopy, `${appUrl}${translate(privacyPolicyPath, locale)}`);
}
