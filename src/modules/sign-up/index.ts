import type { Database } from '../../database/pg-client.js';
import type { Clock } from '../../lib/clock.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import type { PasswordResetService } from '../password-reset/password-reset.service.js';
import { UserRepository } from '../users/user.repository.js';
import type { UserService } from '../users/user.service.js';
import { createSignUpRouter } from './sign-up.routes.js';
import { SignUpService } from './sign-up.service.js';

interface SignUpModuleDeps {
  db: Database;
  clock: Clock;
  appUrl: string;
  users: UserService;
  links: PasswordResetService;
  notifications: NotificationsService;
}

export function createSignUpModule({ db, clock, appUrl, users, links, notifications }: SignUpModuleDeps) {
  const service = new SignUpService(new UserRepository(db), users, links, notifications, clock, appUrl);
  return { router: createSignUpRouter(service), service };
}
