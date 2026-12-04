import type { Logger } from 'pino';
import type { MailMessage, Mailer } from './mailer.js';

export type MailLane = 'transactional' | 'notification';

export const MAIL_CONCURRENCY = 2;

const MAX_PENDING: Record<MailLane, number> = { transactional: 200, notification: 100 };

interface Job {
  message: MailMessage;
  lane: MailLane;
  settle: () => void;
}

export function deliveryFailure(error: unknown) {
  const { code, responseCode, command } = (error ?? {}) as {
    code?: unknown;
    responseCode?: unknown;
    command?: unknown;
  };
  return { code, responseCode, command };
}

export class MailQueue {
  private readonly pending = new Set<Promise<void>>();
  private readonly waiting: Record<MailLane, Job[]> = { transactional: [], notification: [] };
  private readonly counts: Record<MailLane, number> = { transactional: 0, notification: 0 };
  private active = 0;

  constructor(
    private readonly mailer: Mailer,
    private readonly logger: Logger,
  ) {}

  enqueue(message: MailMessage, lane: MailLane = 'transactional'): boolean {
    if (this.counts[lane] >= MAX_PENDING[lane]) {
      this.logger.error({ mail: { subject: message.subject, lane } }, 'E-mail queue full; message dropped');
      return false;
    }
    this.counts[lane] += 1;
    const delivery = new Promise<void>((settle) => this.waiting[lane].push({ message, lane, settle }));
    this.pending.add(delivery);
    void delivery.then(() => this.pending.delete(delivery));
    this.dispatch();
    return true;
  }

  async drain(): Promise<void> {
    await Promise.all([...this.pending]);
  }

  private dispatch(): void {
    while (this.active < MAIL_CONCURRENCY) {
      const job = this.waiting.transactional.shift() ?? this.waiting.notification.shift();
      if (!job) return;
      this.active += 1;
      void this.deliver(job);
    }
  }

  private async deliver({ message, lane, settle }: Job): Promise<void> {
    try {
      await Promise.resolve();
      await this.mailer.send(message);
    } catch (error: unknown) {
      this.logger.error({ mail: { subject: message.subject, ...deliveryFailure(error) } }, 'E-mail delivery failed');
    } finally {
      this.counts[lane] -= 1;
      this.active -= 1;
      settle();
      this.dispatch();
    }
  }
}
