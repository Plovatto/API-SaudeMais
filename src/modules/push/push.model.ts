import '../../docs/zod-extend.js';
import { z } from 'zod';
import type { NotificationType } from '../../database/schema/notifications.js';
import { PUSH_ENDPOINT_MAX_LENGTH } from '../../database/schema/push-subscriptions.js';
import type { Role } from '../../database/schema/users.js';
import { registry } from '../../docs/registry.js';
import type { Locale } from '../../lib/locale.js';
import { localized } from '../../lib/messages.js';
import { endpointInvalid, endpointRequired, endpointUnsupported, keyInvalid } from './push.messages.js';

const KEY_MAX_LENGTH = 256;

const PUSH_SERVICE_HOSTS = ['fcm.googleapis.com', 'push.services.mozilla.com', 'notify.windows.com', 'push.apple.com'];

const isPushServiceUrl = (endpoint: string) => {
  if (!URL.canParse(endpoint)) return false;
  const { hostname } = new URL(endpoint);
  return PUSH_SERVICE_HOSTS.some((host) => hostname === host || hostname.endsWith(`.${host}`));
};

const key = (description: string, example: string) =>
  z.string(localized(keyInvalid)).min(1, localized(keyInvalid)).max(KEY_MAX_LENGTH, localized(keyInvalid)).openapi({
    description,
    example,
  });

export const pushConfigSchema = registry.register(
  'PushConfig',
  z.object({
    publicKey: z.string().nullable().openapi({
      description:
        'VAPID public key (URL-safe base64) the browser passes to `pushManager.subscribe` as `applicationServerKey`. `null` when the server has no web push configured.',
      example: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
    }),
  }),
);

export const pushSubscriptionSchema = registry.register(
  'PushSubscriptionRequest',
  z.strictObject({
    endpoint: z
      .url({ protocol: /^https$/, ...localized(endpointInvalid) })
      .max(PUSH_ENDPOINT_MAX_LENGTH, localized(endpointInvalid))
      .refine(isPushServiceUrl, localized(endpointUnsupported))
      .openapi({
        description:
          'Push service address of the browser subscription; `https` only, up to 2048 characters, on a known browser push service (Google FCM, Mozilla, Windows WNS or Apple).',
        example: 'https://fcm.googleapis.com/fcm/send/abc123',
      }),
    keys: z.strictObject({
      p256dh: key('Public key of the browser subscription (`p256dh`, URL-safe base64).', 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM'),
      auth: key('Authentication secret of the browser subscription (`auth`, URL-safe base64).', 'tBHItJI5svbpez7KI4CCXg'),
    }),
  }),
);

export const pushUnsubscribeSchema = registry.register(
  'PushUnsubscribeRequest',
  z.strictObject({
    endpoint: z
      .string(localized(endpointRequired))
      .min(1, localized(endpointRequired))
      .max(PUSH_ENDPOINT_MAX_LENGTH, localized(endpointInvalid))
      .openapi({
        description: 'Endpoint of the subscription to remove; only subscriptions of the signed-in account are removed.',
        example: 'https://fcm.googleapis.com/fcm/send/abc123',
      }),
  }),
);

export interface PushPayload {
  v: 1;
  id: string | null;
  type: NotificationType;
  title: string;
  body: string;
  lang: Locale;
  role: Role;
  bookingId: string | null;
  createdAt: string;
}

export type PushSubscriptionInput = z.infer<typeof pushSubscriptionSchema>;
