import { AppError } from '../../lib/app-error.js';
import type { ClientInfo } from '../../lib/client-ip.js';
import type { Clock } from '../../lib/clock.js';
import { HOUR } from '../../lib/time.js';
import type { MailQueue } from '../../mail/index.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import type { LoginResponse, RegisterInput } from '../users/user.model.js';
import { hashPassword } from '../users/user.password.js';
import { TERMS_VERSION, type UserService } from '../users/user.service.js';
import { createSessionToken, hashToken } from '../users/user.token.js';
import { accountExistsEmail, confirmationEmail } from './sign-up.mail.js';
import { invalidVerificationToken } from './sign-up.messages.js';
import type { ResendVerificationInput, VerifyEmailInput } from './sign-up.model.js';
import type { SignUpRepository } from './sign-up.repository.js';

export const CONFIRMATION_HOURS = 24;

export class SignUpService {
  constructor(
    private readonly repository: SignUpRepository,
    private readonly accounts: UserService,
    private readonly notifications: NotificationsService,
    private readonly mail: MailQueue,
    private readonly clock: Clock,
    private readonly appUrl: string,
  ) {}

  async register({ fullName, email, phone, password }: RegisterInput): Promise<void> {
    const passwordHash = await hashPassword(password);
    const { token, tokenHash, now, expiresAt } = this.newLink();
    const outcome = await this.repository.request({
      email,
      fullName,
      phone,
      passwordHash,
      termsVersion: TERMS_VERSION,
      tokenHash,
      now,
      expiresAt,
    });
    if (outcome === 'confirmation') this.sendConfirmation(email, token);
    if (outcome === 'notice') {
      this.mail.enqueue(accountExistsEmail(email, `${this.appUrl}/login`, `${this.appUrl}/esqueci-senha`));
    }
  }

  async resend({ email }: ResendVerificationInput): Promise<void> {
    const { token, tokenHash, now, expiresAt } = this.newLink();
    if (await this.repository.refresh(email, tokenHash, now, expiresAt)) this.sendConfirmation(email, token);
  }

  async verify({ token }: VerifyEmailInput, client: ClientInfo): Promise<LoginResponse> {
    const user = await this.repository.confirm(hashToken(token), this.clock.now(), (tx, created) =>
      this.notifications.notifyAdmins(tx, { type: 'user_registered', params: { userId: created.id } }),
    );
    if (!user) {
      const { code, message } = invalidVerificationToken;
      throw new AppError(400, code, message, { token: message });
    }
    return this.accounts.startSession(user, false, client);
  }

  private newLink() {
    const now = this.clock.now();
    return { ...createSessionToken(), now, expiresAt: new Date(now.getTime() + CONFIRMATION_HOURS * HOUR) };
  }

  private sendConfirmation(email: string, token: string): void {
    this.mail.enqueue(confirmationEmail(email, `${this.appUrl}/confirmar-email#token=${token}`, CONFIRMATION_HOURS));
  }
}
