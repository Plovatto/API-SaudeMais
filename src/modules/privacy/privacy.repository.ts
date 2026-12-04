import { desc, eq, inArray, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../../database/pg-client.js';
import { assistantConversations, assistantPendingActions, assistantUsage } from '../../database/schema/assistant.js';
import { attendanceTokens } from '../../database/schema/attendance-tokens.js';
import { bookings } from '../../database/schema/bookings.js';
import { doctorProfiles } from '../../database/schema/doctor-profiles.js';
import { emailPreferences } from '../../database/schema/email-preferences.js';
import { notifications } from '../../database/schema/notifications.js';
import { passwordResetTokens } from '../../database/schema/password-reset-tokens.js';
import { pushSubscriptions } from '../../database/schema/push-subscriptions.js';
import { sessions } from '../../database/schema/sessions.js';
import { pendingSignUps, signUpMails } from '../../database/schema/sign-ups.js';
import { termsAcceptances, users } from '../../database/schema/users.js';
import { publicUserColumns } from '../users/user.repository.js';

export const ANONYMIZED_NAME = '— —';

export const anonymizedEmail = sql<string>`'deleted-' || ${users.id}::text || '@anonymized.invalid'`;

export class PrivacyRepository {
  constructor(private readonly db: Database) {}

  snapshot<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.db.transaction(work, { isolationLevel: 'repeatable read' });
  }

  transaction<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.db.transaction(work);
  }

  async acceptances(userId: string) {
    return this.db
      .select({ version: termsAcceptances.termsVersion, acceptedAt: termsAcceptances.acceptedAt })
      .from(termsAcceptances)
      .where(eq(termsAcceptances.userId, userId))
      .orderBy(desc(termsAcceptances.acceptedAt));
  }

  async lockAccount(tx: Transaction, userId: string) {
    const [account] = await tx
      .select({ ...publicUserColumns, anonymizedAt: users.anonymizedAt })
      .from(users)
      .where(eq(users.id, userId))
      .for('update');
    return account;
  }

  async lockDoctorProfile(tx: Transaction, userId: string): Promise<void> {
    await tx
      .select({ userId: doctorProfiles.userId })
      .from(doctorProfiles)
      .where(eq(doctorProfiles.userId, userId))
      .for('no key update');
  }

  async anonymize(
    tx: Transaction,
    { id, email }: { id: string; email: string },
    { passwordHash, keepName }: { passwordHash: string; keepName: boolean },
    now: Date,
  ) {
    await tx.delete(sessions).where(eq(sessions.userId, id));
    await tx.delete(emailPreferences).where(eq(emailPreferences.userId, id));
    await tx.delete(notifications).where(eq(notifications.userId, id));
    await tx.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, id));
    await tx.delete(passwordResetTokens).where(eq(passwordResetTokens.userId, id));
    await tx.delete(assistantPendingActions).where(eq(assistantPendingActions.userId, id));
    await tx.delete(assistantConversations).where(eq(assistantConversations.userId, id));
    await tx.delete(assistantUsage).where(eq(assistantUsage.userId, id));
    await tx
      .delete(attendanceTokens)
      .where(
        inArray(attendanceTokens.bookingId, tx.select({ id: bookings.id }).from(bookings).where(eq(bookings.patientId, id))),
      );
    await tx.delete(pendingSignUps).where(eq(pendingSignUps.email, email));
    await tx.delete(signUpMails).where(eq(signUpMails.email, email));
    await tx
      .update(users)
      .set({
        ...(!keepName && { fullName: ANONYMIZED_NAME }),
        email: anonymizedEmail,
        phone: null,
        birthDate: null,
        cpf: null,
        heldCpf: null,
        sex: null,
        locale: null,
        localeChosen: false,
        passwordHash,
        passwordChangedAt: now,
        deactivatedAt: now,
        anonymizedAt: now,
        updatedAt: now,
      })
      .where(eq(users.id, id));
  }
}
