import type { RequestHandler } from 'express';
import type { Database } from '../../database/pg-client.js';
import type { Clock } from '../../lib/clock.js';
import { createRequireRole } from '../../middleware/auth.js';
import type { FreeTextTranslator } from '../content-translations/content-translations.free-text.js';
import type { BookingsService } from '../bookings/bookings.service.js';
import type { VisitRecordsService } from '../visit-records/visit-records.service.js';
import { createExamBookingsController } from './exam-bookings.controller.js';
import { ExamBookingsRepository } from './exam-bookings.repository.js';
import { createExamBookingsRouter } from './exam-bookings.routes.js';
import { ExamBookingsService } from './exam-bookings.service.js';

interface ExamBookingsModuleDeps {
  db: Database;
  clock: Clock;
  requireAuth: RequestHandler;
  bookings: BookingsService;
  freeText: FreeTextTranslator;
  visitRecords: VisitRecordsService;
}

export function createExamBookingsModule({
  db,
  clock,
  requireAuth,
  bookings,
  freeText,
  visitRecords,
}: ExamBookingsModuleDeps) {
  const service = new ExamBookingsService(new ExamBookingsRepository(db), bookings, freeText, visitRecords, clock);
  const router = createExamBookingsRouter({
    controller: createExamBookingsController(service),
    requireAuth,
    requirePatient: createRequireRole('patient'),
  });
  return { router, service };
}
