import type { Database } from '../../database/pg-client.js';
import type { Clock } from '../../lib/clock.js';
import type { AppointmentsService } from '../appointments/appointments.service.js';
import type { ClinicalDocumentsService } from '../clinical-documents/clinical-documents.service.js';
import type { ClinicalListsService } from '../clinical-lists/clinical-lists.service.js';
import type { DoctorScheduleService } from '../doctor-schedule/doctor-schedule.service.js';
import type { DocumentSigningService } from '../document-signing/document-signing.service.js';
import type { LabIntegrationService } from '../lab-integration/lab-integration.service.js';
import type { SessionCache } from '../users/user.session-cache.js';
import type { UserService } from '../users/user.service.js';
import type { VisitRecordsService } from '../visit-records/visit-records.service.js';
import { ClinicalDemo } from './seed.clinical.js';
import { SeedRepository } from './seed.repository.js';
import { SeedService } from './seed.service.js';

interface SeedModuleDeps {
  db: Database;
  users: UserService;
  schedules: DoctorScheduleService;
  clock: Clock;
  lab: LabIntegrationService;
  sessions: SessionCache;
  appointments: AppointmentsService;
  clinicalLists: ClinicalListsService;
  documents: ClinicalDocumentsService;
  signing: DocumentSigningService;
  visitRecords: VisitRecordsService;
}

export function createSeedModule({ db, users, schedules, clock, lab, sessions, ...clinical }: SeedModuleDeps) {
  const repository = new SeedRepository(db);
  const demo = new ClinicalDemo({ repository, clock, ...clinical });
  return { service: new SeedService(repository, users, schedules, clock, lab, sessions, demo) };
}
