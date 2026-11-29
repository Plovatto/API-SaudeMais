import type { RequestHandler } from 'express';
import type { Database } from '../../database/pg-client.js';
import type { Clock } from '../../lib/clock.js';
import { createRequireRole } from '../../middleware/auth.js';
import { createTranslationGlossaryController } from './translation-glossary.controller.js';
import { TranslationGlossaryRepository } from './translation-glossary.repository.js';
import { createTranslationGlossaryRouter } from './translation-glossary.routes.js';
import { TranslationGlossaryService } from './translation-glossary.service.js';
import { GlossaryStore } from './translation-glossary.store.js';

interface TranslationGlossaryModuleDeps {
  db: Database;
  clock: Clock;
  requireAuth: RequestHandler;
}

export function createTranslationGlossaryModule({ db, clock, requireAuth }: TranslationGlossaryModuleDeps) {
  const repository = new TranslationGlossaryRepository(db);
  const store = new GlossaryStore(repository, clock);
  const service = new TranslationGlossaryService(repository, store);
  const router = createTranslationGlossaryRouter({
    controller: createTranslationGlossaryController(service),
    requireAuth,
    requireAdmin: createRequireRole('admin'),
  });
  return { router, service, store };
}
