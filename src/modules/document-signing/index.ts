import type { Database } from '../../database/pg-client.js';
import type { Clock } from '../../lib/clock.js';
import { createRequireApiKey } from '../../middleware/api-key.js';
import type { LabIntegrationService } from '../lab-integration/lab-integration.service.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import { createDocumentSigningController } from './document-signing.controller.js';
import { DocumentSigningRepository } from './document-signing.repository.js';
import { createDocumentSigningRouter } from './document-signing.routes.js';
import { DocumentSigningService } from './document-signing.service.js';
import type { SignatureVerifier } from './document-signing.verifier.js';

interface DocumentSigningModuleDeps {
  db: Database;
  clock: Clock;
  verifier: SignatureVerifier;
  notifications: NotificationsService;
  integrations: Pick<LabIntegrationService, 'authenticate'>;
}

export function createDocumentSigningModule({
  db,
  clock,
  verifier,
  notifications,
  integrations,
}: DocumentSigningModuleDeps) {
  const service = new DocumentSigningService(new DocumentSigningRepository(db), verifier, notifications, clock);
  const router = createDocumentSigningRouter({
    controller: createDocumentSigningController(service),
    requireApiKey: createRequireApiKey((apiKey) => integrations.authenticate(apiKey, 'signature')),
  });
  return { router, service };
}
