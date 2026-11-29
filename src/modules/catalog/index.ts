import type { RequestHandler } from 'express';
import type { Database } from '../../database/pg-client.js';
import type { Clock } from '../../lib/clock.js';
import { createRequireRole } from '../../middleware/auth.js';
import type { MachinePrefill } from '../content-translations/content-translations.prefill.js';
import { createCatalogController } from './catalog.controller.js';
import { CatalogRepository } from './catalog.repository.js';
import { createCatalogRouter } from './catalog.routes.js';
import { CatalogService } from './catalog.service.js';

interface CatalogModuleDeps {
  db: Database;
  clock: Clock;
  requireAuth: RequestHandler;
  prefill: MachinePrefill;
}

export function createCatalogModule({ db, clock, requireAuth, prefill }: CatalogModuleDeps) {
  const service = new CatalogService(new CatalogRepository(db, clock), prefill);
  const router = createCatalogRouter({
    controller: createCatalogController(service),
    requireAuth,
    requireAdmin: createRequireRole('admin'),
  });
  return { router, service };
}
