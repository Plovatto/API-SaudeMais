import { sendNotification, type PushSubscription, type RequestOptions } from 'web-push';
import { logger } from '../../config/logger.js';
import { BackgroundTasks } from '../../lib/background-tasks.js';
import type { Clock } from '../../lib/clock.js';
import { recipientLocale } from '../../lib/locale.js';
import { HOUR } from '../../lib/time.js';
import { noticeText } from '../email-notifications/email-notifications.templates.js';
import type { Delivery } from '../notifications/notifications.service.js';
import type { PushPayload } from './push.model.js';
import type { PushRepository, StoredSubscription } from './push.repository.js';
import type { PushConfig } from './push.service.js';

const TTL_SECONDS = (24 * HOUR) / 1000;
const REQUEST_TIMEOUT_MS = 10_000;
const GONE_STATUSES = new Set([404, 410]);

export type PushClient = (subscription: PushSubscription, payload: string, options: RequestOptions) => Promise<unknown>;

export const defaultPushClient: PushClient = sendNotification;

function statusOf(err: unknown): number | undefined {
  if (typeof err !== 'object' || err === null || !('statusCode' in err)) return undefined;
  return typeof err.statusCode === 'number' ? err.statusCode : undefined;
}

function reasonOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export class PushNotifier {
  private readonly tasks = new BackgroundTasks();

  constructor(
    private readonly repository: PushRepository,
    private readonly clock: Clock,
    private readonly config: PushConfig | null,
    private readonly client: PushClient,
  ) {}

  deliver(deliveries: Delivery[]): void {
    if (!this.config || deliveries.length === 0) return;
    const { config } = this;
    this.tasks.run(() => this.send(deliveries, config), 'Push notifications failed');
  }

  settled(): Promise<void> {
    return this.tasks.settled();
  }

  private async send(deliveries: Delivery[], config: PushConfig): Promise<void> {
    const now = this.clock.now();
    const subscriptions = await this.repository.forUsers([...new Set(deliveries.map(({ userId }) => userId))], now);
    const createdAt = now.toISOString();
    const options: RequestOptions = {
      urgency: 'high',
      TTL: TTL_SECONDS,
      timeout: REQUEST_TIMEOUT_MS,
      vapidDetails: { subject: config.subject, publicKey: config.publicKey, privateKey: config.privateKey },
    };
    await Promise.all(
      deliveries.flatMap((delivery) =>
        subscriptions
          .filter(({ userId }) => userId === delivery.userId)
          .map((subscription) => this.push(subscription, delivery, createdAt, options)),
      ),
    );
  }

  private async push(
    subscription: StoredSubscription,
    { type, params, bookingId, audienceRole }: Delivery,
    createdAt: string,
    options: RequestOptions,
  ): Promise<void> {
    const lang = recipientLocale(subscription.locale);
    const payload: PushPayload = {
      v: 1,
      id: null,
      type,
      ...noticeText(type, params ?? {}, audienceRole, lang),
      lang,
      role: audienceRole,
      bookingId: bookingId ?? null,
      createdAt,
    };
    try {
      await this.client(
        { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
        JSON.stringify(payload),
        options,
      );
    } catch (err) {
      const statusCode = statusOf(err);
      if (statusCode !== undefined && GONE_STATUSES.has(statusCode)) {
        await this.repository
          .remove(subscription.id)
          .catch((removal: unknown) => logger.error({ err: removal, subscriptionId: subscription.id }, 'Push subscription cleanup failed'));
        return;
      }
      logger.warn(
        { statusCode, subscriptionId: subscription.id, reason: reasonOf(err) },
        'Push delivery failed',
      );
    }
  }
}
