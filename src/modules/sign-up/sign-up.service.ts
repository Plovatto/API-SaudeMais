import { AppError } from '../../lib/app-error.js';
import type { ClientInfo } from '../../lib/client-ip.js';
import type { Clock } from '../../lib/clock.js';
import { isUniqueViolation } from '../../lib/pg-errors.js';
import { HOUR } from '../../lib/time.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import {
  RESET_TOKEN_MINUTES,
  resetLink,
  type LinkKind,
  type PasswordResetService,
} from '../password-reset/password-reset.service.js';
import type { LoginResponse, RegisterInput } from '../users/user.model.js';
import { hashPassword } from '../users/user.password.js';
import type { LoginCandidate, PendingSignUp, UserRepository } from '../users/user.repository.js';
import { TERMS_VERSION, type UserService } from '../users/user.service.js';
import { accountExistsEmail, inactiveAccountEmail, verificationEmail } from './sign-up.mail.js';
import { invalidVerificationToken } from './sign-up.messages.js';
import type { ResendVerificationInput, VerifyEmailInput } from './sign-up.model.js';

export const VERIFY_TOKEN_HOURS = 24;

export class SignUpService {
  private readonly verifyLink: LinkKind;
  private readonly existingLink: LinkKind;
  private readonly inactiveLink: LinkKind;

  constructor(
    private readonly users: UserRepository,
    private readonly accounts: UserService,
    private readonly links: PasswordResetService,
    private readonly notifications: NotificationsService,
    private readonly clock: Clock,
    appUrl: string,
  ) {
    const loginUrl = `${appUrl}/login`;
    this.verifyLink = {
      purpose: 'verify',
      lifetimeMs: VERIFY_TOKEN_HOURS * HOUR,
      path: '/confirmar-email',
      mail: (to, link) => verificationEmail(to, link, VERIFY_TOKEN_HOURS),
    };
    this.existingLink = {
      ...resetLink,
      mail: (to, link) => accountExistsEmail(to, link, loginUrl, RESET_TOKEN_MINUTES),
    };
    this.inactiveLink = { ...resetLink, mail: (to) => inactiveAccountEmail(to, loginUrl) };
  }

  async register({ fullName, email, phone, password }: RegisterInput): Promise<void> {
    const passwordHash = await hashPassword(password);
    await this.deliver(email, { fullName, phone, passwordHash, termsVersion: TERMS_VERSION, now: this.clock.now() });
  }

  async resend({ email }: ResendVerificationInput): Promise<void> {
    const account = await this.users.findLoginCandidate(email);
    if (account && !account.emailVerifiedAt && !account.deactivatedAt) {
      await this.links.issueLink(account, this.verifyLink);
    }
  }

  async verify({ token }: VerifyEmailInput, client: ClientInfo): Promise<LoginResponse> {
    const user = await this.links.verify(token, (tx, verified) =>
      this.notifications.notifyAdmins(tx, { type: 'user_registered', params: { userId: verified.id } }),
    );
    if (!user) {
      const { code, message } = invalidVerificationToken;
      throw new AppError(400, code, message, { token: message });
    }
    return this.accounts.startSession(user, false, client);
  }

  private async deliver(email: string, pending: PendingSignUp, retried = false): Promise<void> {
    const account = await this.users.findLoginCandidate(email);
    if (account) return this.remind(account, pending);
    try {
      await this.users.createUser({ ...pending, email, roles: ['patient'], verified: false }, (tx, user) =>
        this.links.storeLink(tx, user, this.verifyLink, null),
      );
    } catch (error) {
      if (retried || !isUniqueViolation(error, 'users_email_key')) throw error;
      await this.deliver(email, pending, true);
    }
  }

  private async remind(account: LoginCandidate, pending: PendingSignUp): Promise<void> {
    if (account.emailVerifiedAt) {
      await this.links.issueLink(account, account.deactivatedAt ? this.inactiveLink : this.existingLink);
      return;
    }
    await this.links.issueLink(account, this.verifyLink, {
      before: (tx) => this.users.replacePending(tx, account.id, pending),
    });
  }
}
