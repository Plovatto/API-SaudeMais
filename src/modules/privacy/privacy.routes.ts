import { Router, type Request, type RequestHandler } from 'express';
import {
  conflictResponse,
  errorResponse,
  exampleAccountResponse,
  fieldErrorExample,
  serverBusyResponse,
} from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { HOUR, MINUTE } from '../../lib/time.js';
import { authOf, noStore } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import { invalidCurrentPassword } from '../users/user.messages.js';
import type { PrivacyController } from './privacy.controller.js';
import { DELETION_CONFIRMATION_WORD, deletionNotAllowed } from './privacy.messages.js';
import { consentsSchema, deletionRequestSchema } from './privacy.model.js';

documentOperation({
  method: 'get',
  path: '/api/me/consents',
  operationId: 'listConsents',
  tag: tags.profile.name,
  summary: 'View accepted terms',
  description:
    'Returns the version of the terms of use and privacy policy currently in force and the acceptances of the account that owns the token, with dates. Limit: 120 requests per minute per IP.',
  success: { status: 200, description: 'Current version and acceptances.', schema: consentsSchema },
});

documentOperation({
  method: 'get',
  path: '/api/me/data-export',
  operationId: 'exportPersonalData',
  tag: tags.profile.name,
  summary: 'Download your own data',
  description:
    'Generates a JSON file with the personal data of the account that owns the token, for the portability provided for by the LGPD: `account` (profile, roles and acceptances of the terms), `sessions` (browser and dates, without tokens or IP), `emailPreferences`, `bookings` (bookings as a patient, with the attendance confirmation, the events and only the doctor\'s name), `healthMetrics`, `examResults` (current version of each result), `notifications` and `pushSubscriptions` (browsers subscribed to push, with their address, without keys). Keys are in English and values are returned as stored; names of units, specialties and exams follow the request language. No data from other people is included, other than the doctor\'s name on the person\'s own bookings. Responds as an attachment (`Content-Disposition: attachment; filename=my-data-<date>.json`, or `meus-dados-<date>.json` in Portuguese) and without caching. Each export is recorded in the audit log as `user.data_exported`. Limit: 3 exports per hour per account.',
  success: {
    status: 200,
    description: 'JSON file with the account data.',
    file: {
      mediaTypes: ['application/json'],
      disposition:
        'Always `attachment`, named `my-data-<São Paulo date>.json` (in Portuguese, `meus-dados-<São Paulo date>.json`).',
      example: 'attachment; filename=my-data-2026-11-29.json',
    },
  },
});

documentOperation({
  method: 'post',
  path: '/api/me/deletion',
  operationId: 'deleteAccount',
  tag: tags.profile.name,
  summary: 'Delete your own account',
  description: `Deletes the account of the signed-in user, of any role, as provided for by the LGPD. Requires the current password and the confirmation word (\`${DELETION_CONFIRMATION_WORD.pt}\` or \`${DELETION_CONFIRMATION_WORD.en}\`). In a single transaction: cancels future bookings as a patient (as a patient cancellation, with a system reason and a notice to the doctor) and, for doctors, the future appointments they were going to attend (as a doctor cancellation, with a system reason and a notice to each patient); erases name, e-mail, phone, birth date, language and password, ends all sessions and removes e-mail preferences, notifications, push subscriptions, pending links and attendance confirmation links. Appointments, exams, results and measurements already recorded are kept, tied to the pseudonymized account, for the legal retention period of the chart. A doctor's name remains on the visits and documents they signed, as the chart requires; contact and access data are erased all the same. A farewell e-mail is sent to the old address. After that, signing in with the old e-mail responds as a nonexistent e-mail. The only active administrator gets 409 and must give the administrator role to someone else first. Recorded in the audit log as \`user.anonymized\`. Limits: 10 attempts per IP and 5 wrong current passwords per account every 15 minutes.`,
  body: deletionRequestSchema,
  success: { status: 204, description: 'Account deleted; the session used is no longer valid.' },
  errors: {
    403: exampleAccountResponse,
    409: conflictResponse(deletionNotAllowed),
    422: errorResponse(
      `Incorrect current password (\`${invalidCurrentPassword.code}\`).`,
      fieldErrorExample(invalidCurrentPassword),
    ),
    503: serverBusyResponse,
  },
});

interface PrivacyRouterDeps {
  controller: PrivacyController;
  requireAuth: RequestHandler;
}

export function createPrivacyRouter({ controller, requireAuth }: PrivacyRouterDeps): Router {
  const byAccount = { keyGenerator: (req: Request) => authOf(req).user.id };
  const exportLimitByIp = limitRequests(30, HOUR);
  const exportLimitByAccount = limitRequests(3, HOUR, byAccount);
  const deletionLimit = limitRequests(10, 15 * MINUTE);
  const deletionLimitByAccount = limitRequests(5, 15 * MINUTE, { ...byAccount, skipSuccessfulRequests: true });

  const readLimit = limitRequests(120);

  const router = Router();
  router.get('/api/me/consents', noStore, readLimit, requireAuth, controller.consents);
  router.get('/api/me/data-export', noStore, exportLimitByIp, requireAuth, exportLimitByAccount, controller.exportData);
  router.post('/api/me/deletion', noStore, deletionLimit, requireAuth, deletionLimitByAccount, controller.deleteAccount);
  return router;
}
