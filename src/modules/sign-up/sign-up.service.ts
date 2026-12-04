import type { Transaction } from '../../database/pg-client.js';
import { AppError, invalidData } from '../../lib/app-error.js';
import { recordAudit, systemActor } from '../../lib/audit.js';
import { recipientLocale, type Locale } from '../../lib/locale.js';
import type { ClientInfo } from '../../lib/client-ip.js';
import type { Clock } from '../../lib/clock.js';
import { civilDateIn, CLINIC_TIME_ZONE, HOUR } from '../../lib/time.js';
import type { MailQueue } from '../../mail/index.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import type { LoginResponse, PublicUser, RegisterInput } from '../users/user.model.js';
import { hashPassword, unusablePasswordHash } from '../users/user.password.js';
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

  requestKey(): { requestKey: string; requestKeyHash: string } {
    const { token, tokenHash } = createSessionToken();
    return { requestKey: token, requestKeyHash: tokenHash };
  }

  async register(
    { fullName, email, phone, cpf, sex, birthDate, password }: RegisterInput,
    network: string | null,
    locale: Locale,
    requestKeyHash: string,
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
      requestKeyHash,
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

  async verify({ token, requestKey }: VerifyEmailInput, client: ClientInfo): Promise<LoginResponse> {
    const user = await this.repository.confirm({
      tokenHash: hashToken(token),
      requestKeyHash: requestKey === undefined ? undefined : hashToken(requestKey),
      now: this.clock.now(),
      unusablePassword: () => unusablePasswordHash('public'),
      onCreated: (tx, created, cpfHolderId) => this.announce(tx, created, cpfHolderId),
    });
    if (!user) {
      const { code, message } = invalidVerificationToken;
      throw new AppError(400, code, message, { token: message });
    }
    return this.accounts.startSession(user, false, client);
  }

  private async announce(tx: Transaction, created: PublicUser, cpfHolderId: string | null) {
    if (cpfHolderId) {
      await recordAudit(tx, {
        ...systemActor,
        action: 'user.cpf_held',
        entityType: 'user',
        entityId: created.id,
        metadata: { cpfHolderId },
      });
    }
    return this.notifications.notifyAdmins(tx, {
      type: 'user_registered',
      params: { userId: created.id, ...(cpfHolderId && { cpfHeld: true }) },
    });
  }
}
