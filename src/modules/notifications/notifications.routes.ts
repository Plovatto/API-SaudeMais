import { Router, type RequestHandler } from 'express';
import { forbiddenResponse, notFoundResponse } from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { idParams } from '../../lib/params.js';
import { noStore } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import type { NotificationsController } from './notifications.controller.js';
import { notificationNotFound } from './notifications.messages.js';
import { areaQuery, notificationPageSchema, notificationsQuery, unreadCountSchema } from './notifications.model.js';

const path = '/api/notifications';
const roleErrors = { 403: forbiddenResponse };

documentOperation({
  method: 'get',
  path,
  operationId: 'listNotifications',
  tag: tags.notifications.name,
  summary: 'List notifications',
  description:
    'Notifications of the account for the role of the open area (`role`), newest first, read and unread. `role` must be a role of the account. Limit: 120 reads per minute per IP.',
  query: notificationsQuery,
  success: { status: 200, description: 'Page of notifications.', schema: notificationPageSchema },
  errors: roleErrors,
});

documentOperation({
  method: 'get',
  path: `${path}/unread-count`,
  operationId: 'countUnreadNotifications',
  tag: tags.notifications.name,
  summary: 'Count unread notifications',
  description:
    'How many unread notifications the role of the open area (`role`) has. The number is kept in server memory for up to 10 minutes, so the periodic query does not wake the database; notifications created by the API itself update the number at once, and those created by scheduled jobs appear when it expires. Query only while the tab is visible, every 2 minutes and when focus returns. Limit: 120 reads per minute per IP.',
  query: areaQuery,
  success: { status: 200, description: 'Total of unread notifications.', schema: unreadCountSchema },
  errors: roleErrors,
});

documentOperation({
  method: 'post',
  path: `${path}/{id}/read`,
  operationId: 'readNotification',
  tag: tags.notifications.name,
  summary: 'Mark a notification as read',
  description:
    'Marks the notification as read. Repeating has no effect and keeps the time of the first read. A notification of another account is reported as nonexistent. Limit: 60 requests per minute per IP.',
  params: idParams,
  success: { status: 204, description: 'Notification read.' },
  errors: { 404: notFoundResponse(notificationNotFound) },
});

documentOperation({
  method: 'post',
  path: `${path}/read-all`,
  operationId: 'readAllNotifications',
  tag: tags.notifications.name,
  summary: 'Mark all notifications as read',
  description:
    'Marks as read all notifications of the role of the open area (`role`); those of the other roles of the account do not change. Limit: 60 requests per minute per IP.',
  query: areaQuery,
  success: { status: 204, description: 'Notifications read.' },
  errors: roleErrors,
});

interface NotificationsRouterDeps {
  controller: NotificationsController;
  requireAuth: RequestHandler;
}

export function createNotificationsRouter({ controller, requireAuth }: NotificationsRouterDeps): Router {
  const readLimit = limitRequests(120);
  const writeLimit = limitRequests(60);
  const router = Router();
  router.get(path, readLimit, noStore, requireAuth, controller.page);
  router.get(`${path}/unread-count`, readLimit, noStore, requireAuth, controller.unreadCount);
  router.post(`${path}/read-all`, writeLimit, noStore, requireAuth, controller.markAllRead);
  router.post(`${path}/:id/read`, writeLimit, noStore, requireAuth, controller.markRead);
  return router;
}
