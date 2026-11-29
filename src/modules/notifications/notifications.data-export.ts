import { asc, eq } from 'drizzle-orm';
import { notifications } from '../../database/schema/notifications.js';
import type { DataExportSection } from '../../lib/data-export.js';

export const notificationsDataExport: DataExportSection = {
  key: 'notifications',
  collect: async (tx, { userId }) => {
    const rows = await tx
      .select({
        id: notifications.id,
        audienceRole: notifications.audienceRole,
        type: notifications.type,
        params: notifications.params,
        bookingId: notifications.bookingId,
        readAt: notifications.readAt,
        createdAt: notifications.createdAt,
      })
      .from(notifications)
      .where(eq(notifications.userId, userId))
      .orderBy(asc(notifications.createdAt), asc(notifications.id));
    return rows.map(({ params: { userId: _other, ...params }, bookingId, ...row }) => ({
      ...row,
      params,
      bookingId: row.audienceRole === 'patient' ? bookingId : null,
    }));
  },
};
