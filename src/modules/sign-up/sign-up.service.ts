import { AppError, invalidData } from '../../lib/app-error.js';
import { recipientLocale, type Locale } from '../../lib/locale.js';
import type { ClientInfo } from '../../lib/client-ip.js';
import type { Clock } from '../../lib/clock.js';
import { civilDateIn, CLINIC_TIME_ZONE, HOUR } from '../../lib/time.js';
import type { MailQueue } from '../../mail/index.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import type { LoginResponse, RegisterInput } from '../users/user.model.js';
import { hashPassword } from '../users/user.password.js';
import { birthDateProblem, TERMS_VERSION, type UserService } from '../users/user.service.js';
import { createSessionToken, hashToken } from '../users/user.token.js';
import { accountExistsEmail, confirmationEmail } from './sign-up.mail.js';
import { invalidVerificationToken } from './sign-up.messages.js';
import type { VerifyEmailInput } from './sign-up.model.js';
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

  check({ birthDate }: RegisterInput): void {
    const problem = birthDateProblem(birthDate, civilDateIn(CLINIC_TIME_ZONE, this.clock.now()));
    if (problem) throw invalidData(problem);
  }

  async register(
    { fullName, email, phone, cpf, sex, birthDate, password }: RegisterInput,
    network: string | null,
    locale: Locale,
  ): Promise<void> {
    const passwordHash = await hashPassword(password);
    const { token, tokenHash } = createSessionToken();
    const now = this.clock.now();
    const outcome = await this.repository.request({
      email,
      fullName,
      phone,
      cpf,
      sex,
      birthDate,
      passwordHash,
      termsVersion: TERMS_VERSION,
      locale,
      tokenHash,
      network,
      now,
      expiresAt: new Date(now.getTime() + CONFIRMATION_HOURS * HOUR),
    });
    if (outcome.kind === 'confirmation') {
      const link = `${this.appUrl}/confirmar-email#token=${token}`;
      this.mail.enqueue(confirmationEmail(email, link, CONFIRMATION_HOURS, locale));
    }
    if (outcome.kind === 'notice') {
      this.mail.enqueue(
        accountExistsEmail(email, `${this.appUrl}/login`, `${this.appUrl}/esqueci-senha`, recipientLocale(outcome.locale)),
      );
    }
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
}
