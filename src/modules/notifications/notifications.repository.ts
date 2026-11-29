import { and, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../../database/pg-client.js';
import { notifications } from '../../database/schema/notifications.js';
import { users, type Role } from '../../database/schema/users.js';
import { pageOf, type Page, type Pagination } from '../../lib/pagination.js';
import { isoOrNull } from '../../lib/time.js';
import { hasRole, shownName } from '../users/user.repository.js';
import type { Area, NotificationView } from './notifications.model.js';

export type NewNotification = typeof notifications.$inferInsert;

const ofArea = ({ userId, role }: Area) => and(eq(notifications.userId, userId), eq(notifications.audienceRole, role));

function selectIn(db: Pick<Database, 'select'>, area: Area) {
  return db
    .select({
      id: notifications.id,
      type: notifications.type,
      params: notifications.params,
      bookingId: notifications.bookingId,
      readAt: notifications.readAt,
      createdAt: notifications.createdAt,
      fullName: sql<
        string | null
      >`case when ${notifications.type} = 'user_registered' then (select ${shownName()} from ${users} where ${users.id} = (${notifications.params}->>'userId')::uuid) end`,
    })
    .from(notifications)
    .where(ofArea(area))
    .orderBy(desc(notifications.createdAt), desc(notifications.id))
    .$dynamic();
}

type NotificationRow = Awaited<ReturnType<typeof selectIn>>[number];

function viewOf({ readAt, createdAt, fullName, params, ...row }: NotificationRow): NotificationView {
  return {
    ...row,
    params: fullName === null ? params : { ...params, fullName },
    readAt: isoOrNull(readAt),
    createdAt: createdAt.toISOString(),
  };
}

export class NotificationsRepository {
  constructor(private readonly db: Database) {}

  async insert(tx: Transaction, rows: NewNotification[]): Promise<void> {
    const anonymized = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(inArray(users.id, [...new Set(rows.map(({ userId }) => userId))]), isNotNull(users.anonymizedAt)));
    const gone = new Set(anonymized.map(({ id }) => id));
    const kept = rows.filter(({ userId }) => !gone.has(userId));
    if (kept.length > 0) await tx.insert(notifications).values(kept);
  }

  async activeAdminIds(tx: Transaction): Promise<string[]> {
    const rows = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(isNull(users.deactivatedAt), hasRole('admin')));
    return rows.map((row) => row.id);
  }

  async page(area: Area, pagination: Pagination): Promise<Page<NotificationView>> {
    const result = await pageOf(selectIn(this.db, area), pagination, () => this.db.$count(notifications, ofArea(area)));
    return { ...result, items: result.items.map(viewOf) };
  }

  async latest(area: Area): Promise<NotificationView | null> {
    const [row] = await selectIn(this.db, area).limit(1);
    return row ? viewOf(row) : null;
  }

  unreadCount(area: Area): Promise<number> {
    return this.db.$count(notifications, and(ofArea(area), isNull(notifications.readAt)));
  }

  async markRead(userId: string, id: string, now: Date): Promise<Role | undefined> {
    const [row] = await this.db
      .update(notifications)
      .set({ readAt: sql`coalesce(${notifications.readAt}, ${now})` })
      .where(and(eq(notifications.id, id), eq(notifications.userId, userId)))
      .returning({ role: notifications.audienceRole });
    return row?.role;
  }

  async markAllRead(area: Area, now: Date): Promise<void> {
    await this.db
      .update(notifications)
      .set({ readAt: now })
      .where(and(ofArea(area), isNull(notifications.readAt)));
  }
}
