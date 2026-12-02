import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { errorResponse } from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { authOf, noStore } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import { emailPreferenceSchema, topicNotAvailable, updateEmailPreferencesSchema } from './email-notifications.model.js';
import type { EmailNotificationsService } from './email-notifications.service.js';

const path = '/api/me/email-preferences';
const preferencesSchema = z.array(emailPreferenceSchema);
const limitNote = 'Limit: 120 profile requests per minute per IP.';
const deliveryNote =
  'E-mails go out together with the app notifications, and the reminder for confirmed appointments and exams goes out with the lead time defined in the policy at `reminderLeadHours`, 24 hours by default (up to 10 minutes more, to cover the interval between maintenance rounds). Deactivated accounts do not receive e-mail.';

documentOperation({
  method: 'get',
  path,
  operationId: 'listEmailPreferences',
  tag: tags.profile.name,
  summary: 'View e-mail notifications',
  description: `Lists the e-mail notifications of the account roles, each with the role it belongs to and whether it is on. Without a stored choice, the notification comes on. ${deliveryNote} ${limitNote}`,
  success: { status: 200, description: 'E-mail notifications of the account.', schema: preferencesSchema },
});

documentOperation({
  method: 'patch',
  path,
  operationId: 'updateEmailPreferences',
  tag: tags.profile.name,
  summary: 'Turn e-mail notifications on or off',
  description: `Stores the choice for each notification sent and returns the full list. Notifications not sent stay as they were. Only accepts notifications of the account roles. ${limitNote}`,
  body: updateEmailPreferencesSchema,
  success: { status: 200, description: 'E-mail notifications updated.', schema: preferencesSchema },
  errors: {
    422: errorResponse(`Notification of a role the account does not have (\`${topicNotAvailable.code}\`).`, topicNotAvailable),
  },
});

interface EmailNotificationsRouterDeps {
  service: EmailNotificationsService;
  requireAuth: RequestHandler;
}

export function createEmailNotificationsRouter({ service, requireAuth }: EmailNotificationsRouterDeps): Router {
  const profileLimit = limitRequests(120);
  const router = Router();
  router.get(path, noStore, profileLimit, requireAuth, async (req, res) => {
    res.json(await service.preferences(authOf(req)));
  });
  router.patch(path, noStore, profileLimit, requireAuth, async (req, res) => {
    res.json(await service.update(authOf(req), updateEmailPreferencesSchema.parse(req.body)));
  });
  return router;
}
