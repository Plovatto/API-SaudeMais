import type { RequestHandler } from 'express';
import type { Database } from '../../database/pg-client.js';
import type { Clock } from '../../lib/clock.js';
import { createRequireRole } from '../../middleware/auth.js';
import type { BookingsService } from '../bookings/bookings.service.js';
import { AttendanceRepository } from './attendance.repository.js';
import { createAttendanceRouter } from './attendance.routes.js';
import { AttendanceService } from './attendance.service.js';

interface AttendanceModuleDeps {
  db: Database;
  clock: Clock;
  requireAuth: RequestHandler;
  bookings: BookingsService;
}

export function createAttendanceModule({ db, clock, requireAuth, bookings }: AttendanceModuleDeps) {
  const service = new AttendanceService(new AttendanceRepository(db), bookings, clock);
  const router = createAttendanceRouter({ service, requireAuth, requirePatient: createRequireRole('patient') });
  return { router, service };
}
