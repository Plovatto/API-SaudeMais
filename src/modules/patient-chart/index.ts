import type { RequestHandler } from 'express';
import type { Database } from '../../database/pg-client.js';
import type { Clock } from '../../lib/clock.js';
import { createRequireRole } from '../../middleware/auth.js';
import type { FreeTextTranslator } from '../content-translations/content-translations.free-text.js';
import { createPatientChartController } from './patient-chart.controller.js';
import { PatientChartRepository } from './patient-chart.repository.js';
import { createPatientChartRouter } from './patient-chart.routes.js';
import { PatientChartService } from './patient-chart.service.js';

interface PatientChartModuleDeps {
  db: Database;
  clock: Clock;
  requireAuth: RequestHandler;
  freeText: FreeTextTranslator;
}

export function createPatientChartModule({ db, clock, requireAuth, freeText }: PatientChartModuleDeps) {
  const router = createPatientChartRouter({
    controller: createPatientChartController(new PatientChartService(new PatientChartRepository(db), freeText, clock)),
    requireAuth,
    requireDoctor: createRequireRole('doctor'),
  });
  return { router };
}
