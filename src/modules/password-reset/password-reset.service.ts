import type { AfterCommit, Database, Transaction } from '../../database/pg-client.js';
import type { ResetTokenPurpose } from '../../database/schema/password-reset-tokens.js';
import type { AuditEntry } from '../../lib/audit.js';
import { AppError } from '../../lib/app-error.js';
import type { Clock } from '../../lib/clock.js';
import { EXAMPLE_ACCOUNT_ID } from '../../lib/example-account.js';
import { HOUR, MINUTE } from '../../lib/time.js';
import type { MailMessage, MailQueue } from '../../mail/index.js';
import type { PublicUser } from '../users/user.model.js';
import { hashPassword } from '../users/user.password.js';
import type { UserRepository } from '../users/user.repository.js';
import type { SessionCache } from '../users/user.session-cache.js';
import { createSessionToken, hashToken } from '../users/user.token.js';
import { resetEmail, welcomeEmail } from './password-reset.mail.js';
import type { ResetConfirmInput, ResetRequestInput } from './password-reset.model.js';
import type { PasswordResetRepository } from './password-reset.repository.js';

export const RESET_TOKEN_MINUTES = 30;
export const INVALID_RESET_TOKEN_MESSAGE = 'Este link é inválido ou já venceu. Peça um novo.';
export const WELCOME_TOKEN_HOURS = 72;

export interface LinkKind {
  purpose: ResetTokenPurpose;
  lifetimeMs: number;
  path: string;
  mail: (to: string, link: string) => MailMessage;
}

interface LinkOptions {
  requestedBy?: string | null;
  audit?: AuditEntry | undefined;
  before?: (tx: Transaction) => Promise<boolean>;
}

export const resetLink: LinkKind = {
  purpose: 'reset',
  lifetimeMs: RESET_TOKEN_MINUTES * MINUTE,
  path: '/redefinir-senha',
  mail: (to, link) => resetEmail(to, link, RESET_TOKEN_MINUTES),
};

const welcomeLink: LinkKind = {
  purpose: 'welcome',
  lifetimeMs: WELCOME_TOKEN_HOURS * HOUR,
  path: '/redefinir-senha',
  mail: (to, link) => welcomeEmail(to, link, WELCOME_TOKEN_HOURS),
};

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

  async request({ email }: ResetRequestInput): Promise<void> {
    const user = await this.users.findLoginCandidate(email);
    if (user && !user.deactivatedAt) await this.sendLink(user, null);
  }

  sendLink(user: { id: string; email: string }, requestedBy: string | null, audit?: AuditEntry): Promise<boolean> {
    return this.issueLink(user, resetLink, { requestedBy, audit });
  }

  async issueLink(
    user: { id: string; email: string },
    kind: LinkKind,
    { requestedBy = null, audit, before }: LinkOptions = {},
  ): Promise<boolean> {
    if (user.id === EXAMPLE_ACCOUNT_ID) return true;
    const { link, ...token } = this.newToken(kind);
    const issued = await this.resets.issue({
      userId: user.id,
      requestedBy,
      purpose: kind.purpose,
      ...token,
      audit,
      before,
    });
    if (issued) this.mail.enqueue(kind.mail(user.email, link));
    return issued;
  }

  issueWelcome(tx: Pick<Database, 'insert'>, user: { id: string; email: string }, requestedBy: string) {
    return this.storeLink(tx, user, welcomeLink, requestedBy);
  }

  async storeLink(
    tx: Pick<Database, 'insert'>,
    user: { id: string; email: string },
    kind: LinkKind,
    requestedBy: string | null,
  ): Promise<AfterCommit> {
    const { link, ...token } = this.newToken(kind);
    await this.resets.store(tx, { userId: user.id, requestedBy, purpose: kind.purpose, ...token });
    return () => this.mail.enqueue(kind.mail(user.email, link));
  }

  private newToken({ lifetimeMs, path }: LinkKind) {
    const now = this.clock.now();
    const { token, tokenHash } = createSessionToken();
    return {
      tokenHash,
      now,
      expiresAt: new Date(now.getTime() + lifetimeMs),
      link: `${this.appUrl}${path}#token=${token}`,
    };
  }

  async confirm({ token, password }: ResetConfirmInput): Promise<void> {
    const tokenHash = hashToken(token);
    if (!(await this.resets.isUsable(tokenHash, this.clock.now()))) throw invalidResetToken();
    const passwordHash = await hashPassword(password);
    const userId = await this.resets.consume(tokenHash, passwordHash, this.clock.now());
    if (!userId) throw invalidResetToken();
    this.sessions.invalidateUser(userId);
  }

  verify(
    token: string,
    onVerified: (tx: Transaction, user: PublicUser) => Promise<AfterCommit>,
  ): Promise<PublicUser | undefined> {
    return this.resets.verify(hashToken(token), this.clock.now(), onVerified);
  }
}
