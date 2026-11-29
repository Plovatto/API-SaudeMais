import type { RequestHandler } from 'express';
import type { Database } from '../../database/pg-client.js';
import type { Clock } from '../../lib/clock.js';
import { createRequireRole } from '../../middleware/auth.js';
import type { FreeTextTranslator } from '../content-translations/content-translations.free-text.js';
import { createDoctorScheduleController } from './doctor-schedule.controller.js';
import { DoctorScheduleRepository } from './doctor-schedule.repository.js';
import { createDoctorScheduleRouter } from './doctor-schedule.routes.js';
import { DoctorScheduleService } from './doctor-schedule.service.js';

interface DoctorScheduleModuleDeps {
  db: Database;
  clock: Clock;
  requireAuth: RequestHandler;
  freeText: FreeTextTranslator;
}

export function createDoctorScheduleModule({ db, clock, requireAuth, freeText }: DoctorScheduleModuleDeps) {
  const service = new DoctorScheduleService(new DoctorScheduleRepository(db), freeText, clock);
  const router = createDoctorScheduleRouter({
    controller: createDoctorScheduleController(service),
    requireAuth,
    requireDoctor: createRequireRole('doctor'),
  });
  return { router, service };
}
