import type { AfterCommit, Database } from '../../database/pg-client.js';
import type { AuditEntry } from '../../lib/audit.js';
import { AppError } from '../../lib/app-error.js';
import type { Message } from '../../lib/messages.js';
import type { Clock } from '../../lib/clock.js';
import { EXAMPLE_ACCOUNT_ID } from '../../lib/example-account.js';
import { recipientLocale, type Locale } from '../../lib/locale.js';
import { HOUR, MINUTE } from '../../lib/time.js';
import type { MailQueue } from '../../mail/index.js';
import { hashPassword } from '../users/user.password.js';
import type { UserRepository } from '../users/user.repository.js';
import type { SessionCache } from '../users/user.session-cache.js';
import { createSessionToken, hashToken } from '../users/user.token.js';
import { resetEmail, welcomeEmail } from './password-reset.mail.js';
import type { ResetConfirmInput, ResetRequestInput } from './password-reset.model.js';
import type { PasswordResetRepository } from './password-reset.repository.js';

const RESET_TOKEN_MINUTES = 30;
export const INVALID_RESET_TOKEN_MESSAGE: Message = {
  pt: 'Este link é inválido ou já venceu. Peça um novo.',
  en: 'This link is invalid or has expired. Request a new one.',
};
export const WELCOME_TOKEN_HOURS = 72;

interface MailedUser {
  id: string;
  email: string;
  locale: Locale | null;
}

function invalidResetToken(): AppError {
  return new AppError(400, 'INVALID_RESET_TOKEN', INVALID_RESET_TOKEN_MESSAGE, { token: INVALID_RESET_TOKEN_MESSAGE });
}

export class PasswordResetService {
  constructor(
    private readonly resets: PasswordResetRepository,
    private readonly users: UserRepository,
    private readonly sessions: SessionCache,
    private readonly mail: MailQueue,
    private readonly clock: Clock,
    private readonly appUrl: string,
  ) {}

  async request({ email }: ResetRequestInput, requesterLocale: Locale): Promise<void> {
    const user = await this.users.findLoginCandidate(email);
    if (user && !user.deactivatedAt) await this.sendLink(user, null, undefined, requesterLocale);
  }

  async sendLink(
    user: MailedUser,
    requestedBy: string | null,
    audit?: AuditEntry,
    requesterLocale?: Locale,
  ): Promise<boolean> {
    if (user.id === EXAMPLE_ACCOUNT_ID) return true;
    const { link, ...token } = this.newToken(RESET_TOKEN_MINUTES * MINUTE);
    const issued = await this.resets.issue({ userId: user.id, requestedBy, ...token, audit });
    const locale = recipientLocale(user.locale, requesterLocale);
    if (issued) this.mail.enqueue(resetEmail(user.email, link, RESET_TOKEN_MINUTES, locale));
    return issued;
  }

  async issueWelcome(
    tx: Pick<Database, 'insert'>,
    user: MailedUser,
    requestedBy: string,
    requesterLocale?: Locale,
  ): Promise<AfterCommit> {
    const { link, ...token } = this.newToken(WELCOME_TOKEN_HOURS * HOUR);
    await this.resets.store(tx, { userId: user.id, requestedBy, purpose: 'welcome', ...token });
    const mail = welcomeEmail(user.email, link, WELCOME_TOKEN_HOURS, recipientLocale(user.locale, requesterLocale));
    return () => this.mail.enqueue(mail);
  }

  private newToken(lifetimeMs: number) {
    const now = this.clock.now();
    const { token, tokenHash } = createSessionToken();
    return {
      tokenHash,
      now,
      expiresAt: new Date(now.getTime() + lifetimeMs),
      link: `${this.appUrl}/redefinir-senha#token=${token}`,
    };
  }

  async confirm({ token, password }: ResetConfirmInput): Promise<void> {
    const tokenHash = hashToken(token);
    if (!(await this.resets.isUsable(tokenHash, this.clock.now()))) throw invalidResetToken();
    const passwordHash = await hashPassword(password, 'trusted');
    const userId = await this.resets.consume(tokenHash, passwordHash, this.clock.now());
    if (!userId) throw invalidResetToken();
    this.sessions.invalidateUser(userId);
  }
}
