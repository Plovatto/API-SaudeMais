import type { Database } from '../../database/pg-client.js';
import type { Clock } from '../../lib/clock.js';
import type { MailQueue } from '../../mail/index.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import type { UserService } from '../users/user.service.js';
import { SIGN_UP_MAIL_LIMITS, SignUpRepository } from './sign-up.repository.js';
import { createSignUpRouter } from './sign-up.routes.js';
import { SignUpService } from './sign-up.service.js';

interface SignUpModuleDeps {
  db: Database;
  clock: Clock;
  mail: MailQueue;
  appUrl: string;
  users: UserService;
  notifications: NotificationsService;
}

export function createSignUpModule({ db, clock, mail, appUrl, users, notifications }: SignUpModuleDeps) {
  const repository = new SignUpRepository(db, SIGN_UP_MAIL_LIMITS);
  const service = new SignUpService(repository, users, notifications, mail, clock, appUrl);
  return { router: createSignUpRouter(service), service };
}
