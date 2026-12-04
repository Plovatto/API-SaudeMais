import type { EmailTopic } from '../../database/schema/email-preferences.js';
import { BackgroundTasks } from '../../lib/background-tasks.js';
import type { Clock } from '../../lib/clock.js';
import { HOUR, MINUTE } from '../../lib/time.js';
import { WindowCounter } from '../../lib/window-counter.js';
import type { MailQueue } from '../../mail/index.js';
import type { Delivery } from '../notifications/notifications.service.js';
import { createSessionToken } from '../users/user.token.js';
import { topicOf } from './email-notifications.model.js';
import type { EmailNotificationsRepository } from './email-notifications.repository.js';
import { noticeEmail, reminderEmail } from './email-notifications.templates.js';

const REMINDER_SLACK = 10 * MINUTE;
const NOTICES_PER_RECIPIENT = 20;

export class EmailNotifier {
  private readonly tasks = new BackgroundTasks();
  private readonly notices: WindowCounter;

  constructor(
    private readonly repository: EmailNotificationsRepository,
    private readonly mail: MailQueue,
    private readonly clock: Clock,
    private readonly appUrl: string,
  ) {
    this.notices = new WindowCounter(clock, NOTICES_PER_RECIPIENT, HOUR);
  }

  deliver(deliveries: Delivery[]): void {
    this.tasks.run(() => this.send(deliveries), 'Notification e-mails failed');
  }

  settled(): Promise<void> {
    return this.tasks.settled();
  }

  async remindUpcoming(): Promise<number> {
    const now = this.clock.now();
    const leadHours = await this.repository.reminderLeadHours();
    const reminders = await this.repository.claimReminders(
      now,
      new Date(now.getTime() + leadHours * HOUR + REMINDER_SLACK),
      createSessionToken,
    );
    const dropped = reminders.filter((reminder) => !this.mail.enqueue(reminderEmail(reminder, this.appUrl), 'notification'));
    if (dropped.length > 0) await this.repository.releaseReminders(dropped.map(({ bookingId }) => bookingId), now);
    return reminders.length - dropped.length;
  }

  private async send(deliveries: Delivery[]): Promise<void> {
    const byTopic = new Map<EmailTopic, Delivery[]>();
    for (const delivery of deliveries) {
      const topic = topicOf(delivery.type, delivery.audienceRole);
      if (topic) byTopic.set(topic, [...(byTopic.get(topic) ?? []), delivery]);
    }
    for (const [topic, group] of byTopic) {
      const recipients = await this.repository.recipients(
        group.map((delivery) => delivery.userId),
        topic,
      );
      const byUser = new Map(recipients.map((recipient) => [recipient.userId, recipient]));
      for (const { type, params, bookingId, audienceRole, userId } of group) {
        const recipient = byUser.get(userId);
        if (recipient && this.notices.take(recipient.userId)) {
          this.mail.enqueue(
            noticeEmail(type, params ?? {}, bookingId ?? null, audienceRole, recipient, this.appUrl),
            'notification',
          );
        }
      }
    }
  }
}
