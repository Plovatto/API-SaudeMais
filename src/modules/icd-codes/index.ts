import type { RequestHandler } from 'express';
import type { Database } from '../../database/pg-client.js';
import { createRequireRole } from '../../middleware/auth.js';
import { createIcdCodesController } from './icd-codes.controller.js';
import { IcdCodesRepository } from './icd-codes.repository.js';
import { createIcdCodesRouter } from './icd-codes.routes.js';
import { IcdCodesService } from './icd-codes.service.js';

interface IcdCodesModuleDeps {
  db: Database;
  requireAuth: RequestHandler;
}

export function createIcdCodesModule({ db, requireAuth }: IcdCodesModuleDeps) {
  const repository = new IcdCodesRepository(db);
  const router = createIcdCodesRouter({
    controller: createIcdCodesController(new IcdCodesService(repository)),
    requireAuth,
    requireDoctor: createRequireRole('doctor'),
  });
  return { router, repository };
}
