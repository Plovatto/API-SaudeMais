import type { RequestHandler } from 'express';
import type { Database } from '../../database/pg-client.js';
import type { Clock } from '../../lib/clock.js';
import { createRequireRole } from '../../middleware/auth.js';
import type { FreeTextTranslator } from '../content-translations/content-translations.free-text.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import { createVisitRecordsController } from './visit-records.controller.js';
import { VisitRecordsRepository } from './visit-records.repository.js';
import { createVisitRecordsRouter } from './visit-records.routes.js';
import { VisitRecordsService, type ProblemRecorder } from './visit-records.service.js';

interface VisitRecordsModuleDeps {
  db: Database;
  clock: Clock;
  requireAuth: RequestHandler;
  notifications: NotificationsService;
  freeText: FreeTextTranslator;
  problems: ProblemRecorder;
}

export function createVisitRecordsModule({
  db,
  clock,
  requireAuth,
  notifications,
  freeText,
  problems,
}: VisitRecordsModuleDeps) {
  const service = new VisitRecordsService(db, new VisitRecordsRepository(db), notifications, freeText, clock, problems);
  const router = createVisitRecordsRouter({
    controller: createVisitRecordsController(service),
    requireAuth,
    requirePatient: createRequireRole('patient'),
    requireDoctor: createRequireRole('doctor'),
  });
  return { router, service };
}
