import type { RequestHandler } from 'express';
import type { Database } from '../../database/pg-client.js';
import type { Clock } from '../../lib/clock.js';
import { createRequireRole } from '../../middleware/auth.js';
import type { FreeTextTranslator } from '../content-translations/content-translations.free-text.js';
import type { MachinePrefill } from '../content-translations/content-translations.prefill.js';
import { createAnnouncementsController } from './announcements.controller.js';
import { AnnouncementsRepository } from './announcements.repository.js';
import { createAnnouncementsRouter } from './announcements.routes.js';
import { AnnouncementsService } from './announcements.service.js';

interface AnnouncementsModuleDeps {
  db: Database;
  clock: Clock;
  requireAuth: RequestHandler;
  freeText: FreeTextTranslator;
  prefill: MachinePrefill;
}

export function createAnnouncementsModule({ db, clock, requireAuth, freeText, prefill }: AnnouncementsModuleDeps) {
  const service = new AnnouncementsService(new AnnouncementsRepository(db), freeText, prefill, clock);
  const router = createAnnouncementsRouter({
    controller: createAnnouncementsController(service),
    requireAuth,
    requireAdmin: createRequireRole('admin'),
  });
  return { router, service };
}
