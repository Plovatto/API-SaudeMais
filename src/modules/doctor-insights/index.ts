import type { RequestHandler } from 'express';
import type { Database } from '../../database/pg-client.js';
import type { Clock } from '../../lib/clock.js';
import { createRequireRole } from '../../middleware/auth.js';
import { createDoctorInsightsController } from './doctor-insights.controller.js';
import { DoctorInsightsRepository } from './doctor-insights.repository.js';
import { createDoctorInsightsRouter } from './doctor-insights.routes.js';
import { DoctorInsightsService } from './doctor-insights.service.js';

interface DoctorInsightsModuleDeps {
  db: Database;
  clock: Clock;
  requireAuth: RequestHandler;
}

export function createDoctorInsightsModule({ db, clock, requireAuth }: DoctorInsightsModuleDeps) {
  const router = createDoctorInsightsRouter({
    controller: createDoctorInsightsController(new DoctorInsightsService(new DoctorInsightsRepository(db), clock)),
    requireAuth,
    requireDoctor: createRequireRole('doctor'),
  });
  return { router };
}
