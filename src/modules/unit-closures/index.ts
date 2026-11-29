import type { RequestHandler } from 'express';
import type { Database } from '../../database/pg-client.js';
import type { Clock } from '../../lib/clock.js';
import { createRequireRole } from '../../middleware/auth.js';
import type { BookingsService } from '../bookings/bookings.service.js';
import type { FreeTextTranslator } from '../content-translations/content-translations.free-text.js';
import { createUnitClosuresController } from './unit-closures.controller.js';
import { UnitClosuresRepository } from './unit-closures.repository.js';
import { createUnitClosuresRouter } from './unit-closures.routes.js';
import { UnitClosuresService } from './unit-closures.service.js';

interface UnitClosuresModuleDeps {
  db: Database;
  clock: Clock;
  requireAuth: RequestHandler;
  bookings: BookingsService;
  freeText: FreeTextTranslator;
}

export function createUnitClosuresModule({ db, clock, requireAuth, bookings, freeText }: UnitClosuresModuleDeps) {
  const service = new UnitClosuresService(new UnitClosuresRepository(db), bookings, freeText, clock);
  const router = createUnitClosuresRouter({
    controller: createUnitClosuresController(service),
    requireAuth,
    requireAdmin: createRequireRole('admin'),
    requireDoctor: createRequireRole('doctor'),
  });
  return { router, service };
}
