import type { RequestHandler } from 'express';
import type { Database } from '../../database/pg-client.js';
import type { Clock } from '../../lib/clock.js';
import { DataExportRegistry, type DataExportSection } from '../../lib/data-export.js';
import type { MailQueue } from '../../mail/index.js';
import type { BookingsService } from '../bookings/bookings.service.js';
import type { UserService } from '../users/user.service.js';
import type { SessionCache } from '../users/user.session-cache.js';
import { createPrivacyController } from './privacy.controller.js';
import { PrivacyRepository } from './privacy.repository.js';
import { createPrivacyRouter } from './privacy.routes.js';
import { PrivacyService } from './privacy.service.js';

interface PrivacyModuleDeps {
  db: Database;
  clock: Clock;
  mail: MailQueue;
  appUrl: string;
  requireAuth: RequestHandler;
  users: UserService;
  bookings: BookingsService;
  sessions: SessionCache;
  sections: DataExportSection[];
}

export function createPrivacyModule({ db, clock, mail, appUrl, requireAuth, users, bookings, sessions, sections }: PrivacyModuleDeps) {
  const registry = new DataExportRegistry().register(...sections);
  const service = new PrivacyService(new PrivacyRepository(db), registry, users, bookings, sessions, mail, clock, appUrl);
  const router = createPrivacyRouter({ controller: createPrivacyController(service), requireAuth });
  return { router, service, registry };
}
