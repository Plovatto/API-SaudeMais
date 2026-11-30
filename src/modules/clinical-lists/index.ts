import type { RequestHandler } from 'express';
import type { Database } from '../../database/pg-client.js';
import type { Clock } from '../../lib/clock.js';
import { createRequireRole } from '../../middleware/auth.js';
import type { FreeTextTranslator } from '../content-translations/content-translations.free-text.js';
import { createClinicalListsController } from './clinical-lists.controller.js';
import { createClinicalListsRouter } from './clinical-lists.routes.js';
import { ClinicalListsService } from './clinical-lists.service.js';

interface ClinicalListsModuleDeps {
  db: Database;
  clock: Clock;
  requireAuth: RequestHandler;
  freeText: FreeTextTranslator;
}

export function createClinicalListsModule({ db, clock, requireAuth, freeText }: ClinicalListsModuleDeps) {
  const service = new ClinicalListsService(db, freeText, clock);
  const router = createClinicalListsRouter({
    controller: createClinicalListsController(service),
    requireAuth,
    requirePatient: createRequireRole('patient'),
    requireDoctor: createRequireRole('doctor'),
  });
  return { router, service };
}
