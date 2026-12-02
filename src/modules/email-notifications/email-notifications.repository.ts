import { and, eq, gt, inArray, isNull, lte, ne, not, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Database } from '../../database/pg-client.js';
import { bookings } from '../../database/schema/bookings.js';
import { settings, units } from '../../database/schema/catalog.js';
import { emailPreferences, type EmailTopic } from '../../database/schema/email-preferences.js';
import { DEFAULT_LOCALE, type Locale } from '../../database/schema/locales.js';
import { users } from '../../database/schema/users.js';
import { EXAMPLE_ACCOUNT_ID } from '../../lib/example-account.js';
import { readSettings } from '../../lib/settings.js';
import { discardAttendanceTokens, storeAttendanceTokens } from '../attendance/attendance.repository.js';
import { catalogName } from '../catalog/catalog.names.js';

const doctorUsers = alias(users, 'doctor_users');

const wantsEmail = (topic: EmailTopic) => and(
  isNull(users.deactivatedAt),
  ne(users.id, EXAMPLE_ACCOUNT_ID),
  sql`lower(${users.email}) not like '%.test'`,
  sql`not exists (select 1 from ${emailPreferences} where ${emailPreferences.userId} = ${users.id} and ${emailPreferences.topic} = ${topic} and not ${emailPreferences.enabled})`,
);

const recipientColumns = { userId: users.id, email: users.email, fullName: users.fullName, locale: users.locale };

const recipientLocale = sql<Locale>`coalesce(${users.locale}, ${DEFAULT_LOCALE})`;

export type Recipient = { userId: string; email: string; fullName: string; locale: Locale | null };

export interface Reminder extends Recipient {
  bookingId: string;
  kind: 'appointment' | 'exam';
  startsAt: Date;
  unitName: string;
  unitAddress: string;
  doctorName: string | null;
  attendanceToken: string;
}

export type NewToken = () => { token: string; tokenHash: string };

export class EmailNotificationsRepository {
  constructor(private readonly db: Database) {}

  async disabledTopics(userId: string): Promise<EmailTopic[]> {
    const rows = await this.db
      .select({ topic: emailPreferences.topic })
      .from(emailPreferences)
      .where(and(eq(emailPreferences.userId, userId), not(emailPreferences.enabled)));
    return rows.map(({ topic }) => topic);
  }

  async savePreferences(userId: string, choices: { topic: EmailTopic; enabled: boolean }[], now: Date): Promise<void> {
    await this.db
      .insert(emailPreferences)
      .values(choices.map((choice) => ({ ...choice, userId, updatedAt: now })))
      .onConflictDoUpdate({
        target: [emailPreferences.userId, emailPreferences.topic],
        set: { enabled: sql`excluded.enabled`, updatedAt: sql`excluded.updated_at` },
      });
  }

  recipients(userIds: string[], topic: EmailTopic): Promise<Recipient[]> {
    return this.db
      .select(recipientColumns)
      .from(users)
      .where(and(inArray(users.id, userIds), wantsEmail(topic)));
  }

  releaseReminders(bookingIds: string[], claimedAt: Date): Promise<void> {
    return this.db.transaction(async (tx) => {
      await discardAttendanceTokens(tx, bookingIds, claimedAt);
      await tx
        .update(bookings)
        .set({ remindedAt: null })
        .where(and(inArray(bookings.id, bookingIds), eq(bookings.remindedAt, claimedAt)));
    });
  }

  async reminderLeadHours(): Promise<number> {
    return (await readSettings(this.db, { reminderLeadHours: settings.reminderLeadHours })).reminderLeadHours;
  }

  claimReminders(now: Date, until: Date, newToken: NewToken): Promise<Reminder[]> {
    return this.db.transaction(async (tx) => {
      const due = await tx
        .update(bookings)
        .set({ remindedAt: now })
        .where(
          and(
            eq(bookings.status, 'confirmed'),
            isNull(bookings.remindedAt),
            gt(bookings.startsAt, now),
            lte(bookings.startsAt, until),
          ),
        )
        .returning({ id: bookings.id });
      if (due.length === 0) return [];
      const rows = await tx
        .select({
          ...recipientColumns,
          bookingId: bookings.id,
          kind: bookings.kind,
          startsAt: bookings.startsAt,
          unitName: catalogName('unit', recipientLocale),
          unitAddress: units.address,
          doctorName: doctorUsers.fullName,
        })
        .from(bookings)
        .innerJoin(users, eq(users.id, bookings.patientId))
        .innerJoin(units, eq(units.id, bookings.unitId))
        .leftJoin(doctorUsers, eq(doctorUsers.id, bookings.doctorId))
        .where(and(inArray(bookings.id, due.map(({ id }) => id)), wantsEmail('booking_reminder')));
      const reminders = rows.map((row) => ({ ...row, ...newToken() }));
      await storeAttendanceTokens(
        tx,
        reminders.map(({ bookingId, tokenHash, startsAt }) => ({ bookingId, tokenHash, expiresAt: startsAt })),
        now,
      );
      return reminders.map(({ tokenHash: _tokenHash, token, ...reminder }) => ({ ...reminder, attendanceToken: token }));
    });
  }
}
