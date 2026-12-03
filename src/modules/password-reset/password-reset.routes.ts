import { Router, type RequestHandler } from 'express';
import { errorResponse, serverBusyResponse } from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { publicSecurity } from '../../docs/registry.js';
import { tags } from '../../docs/tags.js';
import { runInBackground } from '../../lib/background.js';
import { DAY, MINUTE } from '../../lib/time.js';
import { localeOf } from '../../middleware/locale.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import { resetConfirmSchema, resetRequestSchema } from './password-reset.model.js';
import { INVALID_RESET_TOKEN_MESSAGE, type PasswordResetService } from './password-reset.service.js';

documentOperation({
  method: 'post',
  path: '/api/password-reset/request',
  operationId: 'requestPasswordReset',
  tag: tags.accounts.name,
  summary: 'Request a password reset link',
  description:
    'Sends the e-mail a link valid for 30 minutes. The response is always 204 and is sent before any lookup, whether or not an active account exists with the e-mail, so it does not reveal who has an account. Only active accounts receive the link, at most one every 30 seconds and 5 per hour; beyond that nothing is sent. Requesting again invalidates the previous link. Limit: 10 requests per IP every 15 minutes and 30 per day.',
  auth: publicSecurity,
  body: resetRequestSchema,
  success: { status: 204, description: 'Request received. If an active account exists with the e-mail, the link follows by e-mail.' },
});

documentOperation({
  method: 'post',
  path: '/api/password-reset/confirm',
  operationId: 'confirmPasswordReset',
  tag: tags.accounts.name,
  summary: 'Set a new password with the link',
  description:
    'Changes the password using the link token, either the reset one or the password-creation one sent when an administrator creates the account. The token is single-use; after the change, all sessions of the account are ended. Limit: 20 attempts per IP every 15 minutes.',
  auth: publicSecurity,
  body: resetConfirmSchema,
  success: { status: 204, description: 'Password reset.' },
  errors: {
    400: errorResponse('Invalid data, or invalid, used or expired link (`INVALID_RESET_TOKEN`).', {
      message: INVALID_RESET_TOKEN_MESSAGE,
      code: 'INVALID_RESET_TOKEN',
      fields: { token: INVALID_RESET_TOKEN_MESSAGE },
    }),
    503: serverBusyResponse,
  },
});

export function createPasswordResetRouter(service: PasswordResetService): Router {
  const requestLimit = limitRequests(10, 15 * MINUTE);
  const requestDailyLimit = limitRequests(30, DAY);
  const confirmLimit = limitRequests(20, 15 * MINUTE);
  const request: RequestHandler = (req, res) => {
    const input = resetRequestSchema.parse(req.body);
    res.status(204).end();
    const locale = localeOf(req);
    runInBackground(() => service.request(input, locale), 'Password reset request failed');
  };
  const confirm: RequestHandler = async (req, res) => {
    await service.confirm(resetConfirmSchema.parse(req.body));
    res.status(204).end();
  };

  const router = Router();
  router.post('/api/password-reset/request', requestLimit, requestDailyLimit, request);
  router.post('/api/password-reset/confirm', confirmLimit, confirm);
  return router;
}
