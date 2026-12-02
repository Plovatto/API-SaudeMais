import type { RequestHandler } from 'express';
import type { Database } from '../../database/pg-client.js';
import type { Clock } from '../../lib/clock.js';
import type { ObjectStorage } from '../../lib/object-storage.js';
import { createRequireApiKey } from '../../middleware/api-key.js';
import { createRequireRole } from '../../middleware/auth.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import { createLabIntegrationController } from './lab-integration.controller.js';
import { LabIntegrationRepository } from './lab-integration.repository.js';
import { createLabIntegrationRouter } from './lab-integration.routes.js';
import { LabIntegrationService } from './lab-integration.service.js';

interface LabIntegrationModuleDeps {
  db: Database;
  clock: Clock;
  requireAuth: RequestHandler;
  notifications: NotificationsService;
  storage?: ObjectStorage | undefined;
}

export function createLabIntegrationModule({
  db,
  clock,
  requireAuth,
  notifications,
  storage,
}: LabIntegrationModuleDeps) {
  const service = new LabIntegrationService(new LabIntegrationRepository(db), notifications, clock, storage);
  const router = createLabIntegrationRouter({
    controller: createLabIntegrationController(service),
    requireAuth,
    requireAdmin: createRequireRole('admin'),
    requireApiKey: createRequireApiKey((apiKey) => service.authenticate(apiKey, 'lab')),
  });
  return { router, service };
}
