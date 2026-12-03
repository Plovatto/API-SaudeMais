import { asc, eq } from 'drizzle-orm';
import { pushSubscriptions } from '../../database/schema/push-subscriptions.js';
import type { DataExportSection } from '../../lib/data-export.js';

export const pushSubscriptionsDataExport: DataExportSection = {
  key: 'pushSubscriptions',
  collect: (tx, { userId }) =>
    tx
      .select({
        endpoint: pushSubscriptions.endpoint,
        createdAt: pushSubscriptions.createdAt,
      })
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, userId))
      .orderBy(asc(pushSubscriptions.createdAt), asc(pushSubscriptions.id)),
};
