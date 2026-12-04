import { runAfterCommit } from '../../database/pg-client.js';
import { conflictError } from '../../lib/app-error.js';
import { recordAudit, type Actor } from '../../lib/audit.js';
import type { Clock } from '../../lib/clock.js';
import type { DataExportRegistry } from '../../lib/data-export.js';
import { refuseExampleOwnAction } from '../../lib/example-account.js';
import { currentLocale } from '../../lib/locale-context.js';
import { recipientLocale } from '../../lib/locale.js';
import { translate, type Message } from '../../lib/messages.js';
import { retryOnDeadlock } from '../../lib/pg-errors.js';
import { CLINIC_TIME_ZONE, civilDateIn } from '../../lib/time.js';
import type { MailQueue } from '../../mail/index.js';
import { unauthenticated } from '../../middleware/auth.js';
import type { BookingsService } from '../bookings/bookings.service.js';
import { unusablePasswordHash } from '../users/user.password.js';
import { lockAdminSet, otherActiveAdmins } from '../users/user.repository.js';
import { TERMS_VERSION, type UserService } from '../users/user.service.js';
import type { SessionCache } from '../users/user.session-cache.js';
import { farewellEmail } from './privacy.mail.js';
import {
  deletionCancelReason,
  deletionNotAllowed,
  doctorDeletionCancelReason,
  exportFileName,
} from './privacy.messages.js';
import type { Consents, DeletionRequest } from './privacy.model.js';
import type { PrivacyRepository } from './privacy.repository.js';

export const DATA_EXPORT_FORMAT = 'saudemais.personal-data';
export const DATA_EXPORT_VERSION = 1;

export interface DataExportFile {
  fileName: string;
  document: Record<string, unknown>;
}

export class PrivacyService {
  constructor(
    private readonly repository: PrivacyRepository,
    private readonly sections: DataExportRegistry,
    private readonly users: UserService,
    private readonly bookings: BookingsService,
    private readonly sessions: SessionCache,
    private readonly mail: MailQueue,
    private readonly clock: Clock,
    private readonly appUrl: string,
  ) {}

  async consents(userId: string): Promise<Consents> {
    const acceptances = await this.repository.acceptances(userId);
    return {
      currentVersion: TERMS_VERSION,
      acceptances: acceptances.map(({ version, acceptedAt }) => ({ version, acceptedAt: acceptedAt.toISOString() })),
    };
  }

  async exportData(actor: Actor): Promise<DataExportFile> {
    const now = this.clock.now();
    const locale = currentLocale();
    const collected = await this.repository.snapshot(async (tx) => {
      const data = await this.sections.collect(tx, { userId: actor.actorId, locale });
      await recordAudit(tx, { ...actor, action: 'user.data_exported', entityType: 'user', entityId: actor.actorId });
      return data;
    });
    return {
      fileName: `${translate(exportFileName, locale)}-${civilDateIn(CLINIC_TIME_ZONE, now)}.json`,
      document: { format: DATA_EXPORT_FORMAT, version: DATA_EXPORT_VERSION, generatedAt: now, ...collected },
    };
  }

  async deleteAccount(actor: Actor, { currentPassword }: DeletionRequest): Promise<void> {
    const userId = actor.actorId;
    refuseExampleOwnAction(await this.users.profile(userId));
    await this.users.ensureCurrentPassword(userId, currentPassword);
    const passwordHash = await unusablePasswordHash();
    const locale = currentLocale();
    const reasonOf = (message: Message) => ({ text: translate(message, locale), locale });
    const { farewell, afterCommit } = await retryOnDeadlock(() =>
      this.repository.transaction(async (tx) => {
        const now = this.clock.now();
        await lockAdminSet(tx);
        const account = await this.repository.lockAccount(tx, userId);
        if (!account || account.anonymizedAt) throw unauthenticated();
        if (account.roles.includes('admin') && (await otherActiveAdmins(tx, userId)) === 0)
          throw conflictError(deletionNotAllowed);
        const doctor = account.roles.includes('doctor');
        if (doctor) await this.repository.lockDoctorProfile(tx, userId);
        const cancelled = [
          await this.bookings.cancelForAccount(tx, userId, ['patient'], {
            role: 'patient',
            userId,
            reason: reasonOf(deletionCancelReason),
          }),
          ...(doctor
            ? [
                await this.bookings.cancelForAccount(tx, userId, ['doctor'], {
                  role: 'doctor',
                  userId,
                  reason: reasonOf(doctorDeletionCancelReason),
                }),
              ]
            : []),
        ];
        await this.repository.anonymize(tx, account, { passwordHash, keepName: doctor }, now);
        await recordAudit(tx, { ...actor, action: 'user.anonymized', entityType: 'user', entityId: userId });
        return {
          farewell: farewellEmail(account.email, this.appUrl, recipientLocale(account.locale, locale)),
          afterCommit: () => cancelled.forEach(runAfterCommit),
        };
      }),
    );
    this.sessions.invalidateUser(userId);
    runAfterCommit(afterCommit);
    this.mail.enqueue(farewell);
  }
}
