import { Router, type RequestHandler } from 'express';
import { forbiddenResponse, notFoundResponse } from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { idParams } from '../../lib/params.js';
import { guarded, noStore } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import type { AnnouncementsController } from './announcements.controller.js';
import { announcementNotFound } from './announcements.messages.js';
import {
  announcementPageSchema,
  announcementReachResultSchema,
  announcementReachSchema,
  announcementSchema,
  announcementsQuery,
  createAnnouncementSchema,
  MAX_VISIBLE_ANNOUNCEMENTS,
  updateAnnouncementSchema,
  visibleAnnouncementsSchema,
  visibleQuery,
} from './announcements.model.js';

const adminPath = '/api/admin/announcements';
const missing = { 404: notFoundResponse(announcementNotFound), 403: forbiddenResponse };

documentOperation({
  method: 'get',
  path: adminPath,
  operationId: 'adminListAnnouncements',
  tag: tags.administration.name,
  summary: 'List announcements',
  description:
    'Paginated list of announcements, newest first, with the status of each calculated at query time (`scheduled`, `active` or `ended`), the audience (roles, units and specialties) and how many people have seen (`seenCount`) and dismissed (`dismissedCount`) it. `status` filters by status. Limit: 120 requests per minute per IP.',
  query: announcementsQuery,
  success: { status: 200, description: 'Page of announcements.', schema: announcementPageSchema },
  errors: { 403: forbiddenResponse },
});

documentOperation({
  method: 'post',
  path: `${adminPath}/reach`,
  operationId: 'adminEstimateAnnouncementReach',
  tag: tags.administration.name,
  summary: 'Estimate the reach of an audience',
  description:
    'Counts how many active accounts would see an announcement with the submitted audience (roles, units and specialties) now, without counting the same person twice. Uses the same display rules: a patient with an active upcoming booking, or one from the last 12 months, at the unit or specialty; a doctor through the unit and specialty where they work; an administrator always. Stores nothing. Limit: 120 requests per minute per IP.',
  body: announcementReachSchema,
  success: { status: 200, description: 'Estimated reach.', schema: announcementReachResultSchema },
  errors: { 403: forbiddenResponse },
});

documentOperation({
  method: 'post',
  path: adminPath,
  operationId: 'adminCreateAnnouncement',
  tag: tags.administration.name,
  summary: 'Create an announcement',
  description:
    'Creates an announcement for the chosen roles and, if sent, only for the given units and specialties. A nonexistent unit or specialty, or an administrators-only audience with units or specialties, returns 400. Without `startsAt`, it goes live now; without `endsAt`, it stays until deleted; an `endsAt` that is not in the future returns 400. The text is plain and appears as written. Records `announcement.created` in the audit log. Limit: 60 requests per minute per IP.',
  body: createAnnouncementSchema,
  success: { status: 201, description: 'Announcement created.', schema: announcementSchema },
  errors: { 403: forbiddenResponse },
});

documentOperation({
  method: 'patch',
  path: `${adminPath}/{id}`,
  operationId: 'adminUpdateAnnouncement',
  tag: tags.administration.name,
  summary: 'Update an announcement',
  description:
    'Changes only the fields sent; `endsAt: null` removes the end and a list of units or specialties replaces the previous one (empty: all). The end must remain after the start, and a new `endsAt` must be in the future. Records `announcement.updated` in the audit log, with the names of the changed fields. Limit: 60 requests per minute per IP.',
  params: idParams,
  body: updateAnnouncementSchema,
  success: { status: 200, description: 'Announcement updated.', schema: announcementSchema },
  errors: missing,
});

documentOperation({
  method: 'delete',
  path: `${adminPath}/{id}`,
  operationId: 'adminDeleteAnnouncement',
  tag: tags.administration.name,
  summary: 'Delete an announcement',
  description:
    'Permanently deletes the announcement; it disappears at once for those who saw it. Records `announcement.deleted` in the audit log, keeping the title. Limit: 60 requests per minute per IP.',
  params: idParams,
  success: { status: 204, description: 'Announcement deleted.' },
  errors: missing,
});

documentOperation({
  method: 'get',
  path: '/api/announcements',
  operationId: 'listAnnouncements',
  tag: tags.notifications.name,
  summary: 'View live announcements',
  description: `Announcements live now for the role of the open area (\`role\`, one of the account's roles), at most ${MAX_VISIBLE_ANNOUNCEMENTS}: critical ones first and, within each group, the most recently started. An account only sees the announcements for its own roles. Units and specialties restrict the audience: a patient is included with an active upcoming booking, or one from the last 12 months, there; a doctor, through the unit and specialty where they work; an administrator sees everything meant for administrators. Announcements dismissed by the account do not come back, on any device. Each announcement returned counts as seen by the account, only once, for the metrics. The client may query when opening the area and when focus returns. Limit: 120 requests per minute per IP.`,
  query: visibleQuery,
  success: { status: 200, description: 'Live announcements.', schema: visibleAnnouncementsSchema },
  errors: { 403: forbiddenResponse },
});

documentOperation({
  method: 'put',
  path: '/api/announcements/{id}/dismissal',
  operationId: 'dismissAnnouncement',
  tag: tags.notifications.name,
  summary: 'Dismiss an announcement',
  description:
    'Dismisses the announcement for the account, on all devices; it no longer appears in `GET /api/announcements`. Repeating changes nothing. Only valid for a live announcement addressed to the account in one of its roles; any other returns 404. Limit: 60 requests per minute per IP.',
  params: idParams,
  success: { status: 204, description: 'Announcement dismissed.' },
  errors: { 404: notFoundResponse(announcementNotFound) },
});

interface AnnouncementsRouterDeps {
  controller: AnnouncementsController;
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
}

export function createAnnouncementsRouter({
  controller,
  requireAuth,
  requireAdmin,
}: AnnouncementsRouterDeps): Router {
  const readLimit = limitRequests(120);
  const writeLimit = limitRequests(60);
  const adminRead = [readLimit, ...guarded(requireAuth, requireAdmin)];
  const adminWrite = [writeLimit, ...guarded(requireAuth, requireAdmin)];
  const router = Router();
  router.get(adminPath, ...adminRead, controller.page);
  router.post(`${adminPath}/reach`, ...adminRead, controller.reach);
  router.post(adminPath, ...adminWrite, controller.create);
  router.patch(`${adminPath}/:id`, ...adminWrite, controller.update);
  router.delete(`${adminPath}/:id`, ...adminWrite, controller.remove);
  router.get('/api/announcements', readLimit, noStore, requireAuth, controller.visible);
  router.put('/api/announcements/:id/dismissal', writeLimit, noStore, requireAuth, controller.dismiss);
  return router;
}
