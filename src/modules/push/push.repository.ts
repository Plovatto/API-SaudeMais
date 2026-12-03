import { and, desc, eq, gt, inArray, isNull, notInArray } from 'drizzle-orm';
import type { Database } from '../../database/pg-client.js';
import { pushSubscriptions } from '../../database/schema/push-subscriptions.js';
import { sessions } from '../../database/schema/sessions.js';
import { users } from '../../database/schema/users.js';
import type { Locale } from '../../lib/locale.js';

export const MAX_SUBSCRIPTIONS_PER_USER = 10;

export interface SubscriptionKeys {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface StoredSubscription extends SubscriptionKeys {
  id: string;
  userId: string;
  locale: Locale | null;
}

export class PushRepository {
  constructor(private readonly db: Database) {}

  save(userId: string, sessionId: string, subscription: SubscriptionKeys, now: Date): Promise<void> {
    return this.db.transaction(async (tx) => {
      await tx
        .insert(pushSubscriptions)
        .values({ ...subscription, userId, sessionId, createdAt: now })
        .onConflictDoUpdate({
          target: pushSubscriptions.endpoint,
          set: { userId, sessionId, p256dh: subscription.p256dh, auth: subscription.auth, createdAt: now },
        });
      const owned = eq(pushSubscriptions.userId, userId);
      await tx.delete(pushSubscriptions).where(
        and(
          owned,
          notInArray(
            pushSubscriptions.id,
            tx
              .select({ id: pushSubscriptions.id })
              .from(pushSubscriptions)
              .where(owned)
              .orderBy(desc(pushSubscriptions.createdAt), desc(pushSubscriptions.id))
              .limit(MAX_SUBSCRIPTIONS_PER_USER),
          ),
        ),
      );
    });
  }

  async removeOwned(userId: string, endpoint: string): Promise<void> {
    await this.db
      .delete(pushSubscriptions)
      .where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)));
  }

  async remove(id: string): Promise<void> {
    await this.db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, id));
  }

  forUsers(userIds: string[], now: Date): Promise<StoredSubscription[]> {
    return this.db
      .select({
        id: pushSubscriptions.id,
        userId: pushSubscriptions.userId,
        endpoint: pushSubscriptions.endpoint,
        p256dh: pushSubscriptions.p256dh,
        auth: pushSubscriptions.auth,
        locale: users.locale,
      })
      .from(pushSubscriptions)
      .innerJoin(users, eq(users.id, pushSubscriptions.userId))
      .innerJoin(sessions, eq(sessions.id, pushSubscriptions.sessionId))
      .where(
        and(
          inArray(pushSubscriptions.userId, userIds),
          isNull(users.deactivatedAt),
          gt(sessions.expiresAt, now),
          gt(sessions.absoluteExpiresAt, now),
        ),
      );
  }
}
