import type { RequestHandler } from 'express';
import type { Database } from '../../database/pg-client.js';
import type { Clock } from '../../lib/clock.js';
import { createRequireRole } from '../../middleware/auth.js';
import { createVisitRatingsController } from './visit-ratings.controller.js';
import { VisitRatingsRepository } from './visit-ratings.repository.js';
import { createVisitRatingsRouter } from './visit-ratings.routes.js';
import { VisitRatingsService } from './visit-ratings.service.js';

interface VisitRatingsModuleDeps {
  db: Database;
  clock: Clock;
  requireAuth: RequestHandler;
}

export function createVisitRatingsModule({ db, clock, requireAuth }: VisitRatingsModuleDeps) {
  const service = new VisitRatingsService(new VisitRatingsRepository(db), clock);
  const router = createVisitRatingsRouter({
    controller: createVisitRatingsController(service),
    requireAuth,
    requirePatient: createRequireRole('patient'),
  });
  return { router };
}
