import { and, asc, eq, inArray, lt, lte, sql } from 'drizzle-orm';
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core';
import { logger } from '../config/logger.js';
import type { Database, Transaction } from '../database/pg-client.js';
import { assistantConversations, assistantPendingActions, assistantUsage } from '../database/schema/assistant.js';
import { attendanceTokens } from '../database/schema/attendance-tokens.js';
import { settings } from '../database/schema/catalog.js';
import { auditLogs } from '../database/schema/audit-logs.js';
import { notifications } from '../database/schema/notifications.js';
import { passwordResetTokens } from '../database/schema/password-reset-tokens.js';
import { sessions } from '../database/schema/sessions.js';
import { pendingSignUps, signUpMails } from '../database/schema/sign-ups.js';
import type { Clock } from '../lib/clock.js';
import { readSettings } from '../lib/settings.js';
import { addCivilDays, CLINIC_TIME_ZONE, civilDateIn, DAY, HOUR } from '../lib/time.js';
import { CONVERSATION_RETENTION_DAYS, USAGE_RETENTION_DAYS } from '../modules/assistant/assistant.model.js';
import type { BookingsService } from '../modules/bookings/bookings.service.js';
import type { EmailNotifier } from '../modules/email-notifications/email-notifications.notifier.js';
import type { NotificationsService } from '../modules/notifications/notifications.service.js';

const MAINTENANCE_LOCK = 727_004;

const RESET_TOKEN_RETENTION = 48 * HOUR;
const SIGN_UP_MAIL_RETENTION = 2 * DAY;
const ATTENDANCE_TOKEN_RETENTION = 2 * DAY;
const PURGE_BATCH = 5000;

async function purgeInBatches(
  db: Database,
  deleteBatch: (tx: Transaction, limit: number) => Promise<unknown[]>,
): Promise<number> {
  let purged = 0;
  for (;;) {
    const batch = await db.transaction((tx) => deleteBatch(tx, PURGE_BATCH));
    purged += batch.length;
    if (batch.length < PURGE_BATCH) return purged;
  }
}

function purgeBefore(db: Database, table: PgTable, id: AnyPgColumn, at: AnyPgColumn, before: Date) {
  return purgeInBatches(db, (tx, limit) =>
    tx
      .delete(table)
      .where(inArray(id, tx.select({ id }).from(table).where(lt(at, before)).orderBy(asc(at)).limit(limit)))
      .returning({ id }),
  );
}

interface MaintenanceDeps {
  db: Database;
  clock: Clock;
  bookings: BookingsService;
  notifications: NotificationsService;
  reminders: Pick<EmailNotifier, 'remindUpcoming'>;
  resetExample?: () => Promise<boolean>;
}

type LockRow = { acquired: boolean };

export function createMaintenance({
  db,
  clock,
  bookings,
  notifications: notificationsService,
  reminders,
  resetExample,
}: MaintenanceDeps) {
  let lastExampleReset = 0;
  const restoreExample = async () => {
    const now = clock.now().getTime();
    if (!resetExample || (lastExampleReset > 0 && now - lastExampleReset < DAY)) return false;
    try {
      const restored = await resetExample();
      lastExampleReset = now;
      return restored;
    } catch (err) {
      logger.error({ err }, 'Example account reset failed');
      return false;
    }
  };

  const purge = async () => {
    const now = clock.now();
    const before = (age: number) => new Date(now.getTime() - age);
    const retention = await readSettings(db, {
      notificationDays: settings.notificationRetentionDays,
      auditDays: settings.auditRetentionDays,
    });
    const { purged, recipients } = await db.transaction(async (tx) => {
      const deleted = async (rows: PromiseLike<unknown[]>) => (await rows).length;
      const oldNotifications = await tx
        .delete(notifications)
        .where(lt(notifications.createdAt, before(retention.notificationDays * DAY)))
        .returning({ userId: notifications.userId, audienceRole: notifications.audienceRole });
      return {
        recipients: oldNotifications,
        purged: {
          sessions: await deleted(
            tx.delete(sessions).where(lte(sessions.expiresAt, now)).returning({ id: sessions.id }),
          ),
          resetTokens: await deleted(
            tx
              .delete(passwordResetTokens)
              .where(lt(passwordResetTokens.expiresAt, before(RESET_TOKEN_RETENTION)))
              .returning({ id: passwordResetTokens.id }),
          ),
          notifications: oldNotifications.length,
        },
      };
    });
    const auditLogsPurged = await purgeBefore(
      db,
      auditLogs,
      auditLogs.id,
      auditLogs.createdAt,
      before(retention.auditDays * DAY),
    );
    const pendingSignUpsPurged = await purgeBefore(db, pendingSignUps, pendingSignUps.id, pendingSignUps.expiresAt, now);
    const signUpMailsPurged = await purgeBefore(
      db,
      signUpMails,
      signUpMails.id,
      signUpMails.sentAt,
      before(SIGN_UP_MAIL_RETENTION),
    );
    const attendanceTokensPurged = await purgeBefore(
      db,
      attendanceTokens,
      attendanceTokens.id,
      attendanceTokens.expiresAt,
      before(ATTENDANCE_TOKEN_RETENTION),
    );
    const assistantConversationsPurged = await purgeBefore(
      db,
      assistantConversations,
      assistantConversations.id,
      assistantConversations.updatedAt,
      before(CONVERSATION_RETENTION_DAYS * DAY),
    );
    const assistantActionsExpired = await db
      .update(assistantPendingActions)
      .set({ status: 'expired', resolvedAt: now })
      .where(and(eq(assistantPendingActions.status, 'pending'), lte(assistantPendingActions.expiresAt, now)))
      .returning({ id: assistantPendingActions.id });
    const assistantUsagePurged = await db
      .delete(assistantUsage)
      .where(lt(assistantUsage.day, addCivilDays(civilDateIn(CLINIC_TIME_ZONE, now), -USAGE_RETENTION_DAYS)))
      .returning({ userId: assistantUsage.userId });
    notificationsService.forget(recipients);
    return {
      ...purged,
      auditLogs: auditLogsPurged,
      pendingSignUps: pendingSignUpsPurged,
      signUpMails: signUpMailsPurged,
      attendanceTokens: attendanceTokensPurged,
      assistantConversations: assistantConversationsPurged,
      assistantActionsExpired: assistantActionsExpired.length,
      assistantUsage: assistantUsagePurged.length,
    };
  };

  const run = async () => ({
    expired: await bookings.expireOverdue(),
    examsCompleted: await bookings.completeEndedExams(),
    remindersSent: await reminders.remindUpcoming(),
    purged: await purge(),
    exampleRestored: await restoreExample(),
  });

  const runExclusive = () =>
    db.transaction(async (tx) => {
      const { rows } = (await tx.execute<LockRow>(
        sql`select pg_try_advisory_xact_lock(${MAINTENANCE_LOCK}, 0) as acquired`,
      )) as { rows: LockRow[] };
      if (!rows[0]?.acquired) {
        logger.warn('Maintenance skipped: another run is in progress');
        return undefined;
      }
      await tx.execute(sql`set local idle_in_transaction_session_timeout = '10min'`);
      const report = await run();
      logger.info({ report }, 'Maintenance finished');
      return report;
    });

  return { run, runExclusive };
}
