import type { RequestHandler } from 'express';
import type { Database } from '../../database/pg-client.js';
import type { Clock } from '../../lib/clock.js';
import { createRequireRole } from '../../middleware/auth.js';
import type { SignatureVerifier } from '../document-signing/document-signing.verifier.js';
import type { MedicationRecorder } from '../clinical-lists/clinical-lists.service.js';
import type { FreeTextTranslator } from '../content-translations/content-translations.free-text.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import { createClinicalDocumentsController } from './clinical-documents.controller.js';
import { ClinicalDocumentsRepository } from './clinical-documents.repository.js';
import { createClinicalDocumentsRouter } from './clinical-documents.routes.js';
import { ClinicalDocumentsService } from './clinical-documents.service.js';

interface ClinicalDocumentsModuleDeps {
  db: Database;
  clock: Clock;
  appUrl: string;
  requireAuth: RequestHandler;
  notifications: NotificationsService;
  verifier: SignatureVerifier;
  medications: MedicationRecorder;
  freeText: FreeTextTranslator;
}

export function createClinicalDocumentsModule({
  db,
  clock,
  appUrl,
  requireAuth,
  notifications,
  verifier,
  medications,
  freeText,
}: ClinicalDocumentsModuleDeps) {
  const service = new ClinicalDocumentsService(
    new ClinicalDocumentsRepository(db),
    notifications,
    clock,
    appUrl,
    verifier,
    medications,
    freeText,
  );
  const router = createClinicalDocumentsRouter({
    controller: createClinicalDocumentsController(service),
    requireAuth,
    requirePatient: createRequireRole('patient'),
    requireDoctor: createRequireRole('doctor'),
  });
  return { router, service };
}
