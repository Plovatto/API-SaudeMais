import { Router, type RequestHandler } from 'express';
import { documentOperation } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { authOf, noStore } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import { pushConfigSchema, pushSubscriptionSchema, pushUnsubscribeSchema } from './push.model.js';
import type { PushService } from './push.service.js';

const path = '/api/notifications/push';
const subscriptionPath = `${path}/subscription`;

documentOperation({
  method: 'get',
  path: `${path}/config`,
  operationId: 'getPushConfig',
  tag: tags.notifications.name,
  summary: 'Get the web push configuration',
  description:
    'Returns the VAPID public key the browser needs to subscribe to web push, or `null` when the server has no web push configured. Limit: 120 reads per minute per IP.',
  success: { status: 200, description: 'Web push configuration.', schema: pushConfigSchema },
});

documentOperation({
  method: 'put',
  path: subscriptionPath,
  operationId: 'savePushSubscription',
  tag: tags.notifications.name,
  summary: 'Save a web push subscription',
  description:
    'Binds the browser subscription to the signed-in account and to the current session. The `endpoint` identifies the browser, so repeating the call updates the same subscription, and a subscription moves to the account and session that sent it last. The subscription disappears when the session ends (sign-out, expiry, revocation, password reset or account deletion). An account keeps at most 10 subscriptions; the oldest are dropped. Notices of any role the account has are then pushed at once, in the language of the account, without waiting for the client to ask. Limit: 60 requests per minute per IP.',
  body: pushSubscriptionSchema,
  success: { status: 204, description: 'Subscription saved.' },
});

documentOperation({
  method: 'delete',
  path: subscriptionPath,
  operationId: 'deletePushSubscription',
  tag: tags.notifications.name,
  summary: 'Delete a web push subscription',
  description:
    'Removes the subscription with that `endpoint` from the signed-in account. A subscription of another account, or one that does not exist, is ignored. Limit: 60 requests per minute per IP.',
  body: pushUnsubscribeSchema,
  success: { status: 204, description: 'Subscription deleted.' },
});

interface PushRouterDeps {
  service: PushService;
  requireAuth: RequestHandler;
}

export function createPushRouter({ service, requireAuth }: PushRouterDeps): Router {
  const readLimit = limitRequests(120);
  const writeLimit = limitRequests(60);
  const router = Router();
  router.get(`${path}/config`, readLimit, noStore, requireAuth, (_req, res) => {
    res.json(service.publicConfig());
  });
  router.put(subscriptionPath, writeLimit, noStore, requireAuth, async (req, res) => {
    await service.subscribe(authOf(req), pushSubscriptionSchema.parse(req.body));
    res.status(204).end();
  });
  router.delete(subscriptionPath, writeLimit, noStore, requireAuth, async (req, res) => {
    await service.unsubscribe(authOf(req), pushUnsubscribeSchema.parse(req.body).endpoint);
    res.status(204).end();
  });
  return router;
}
