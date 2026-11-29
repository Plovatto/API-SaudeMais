import type { RequestHandler } from 'express';
import type { Database } from '../../database/pg-client.js';
import type { Clock } from '../../lib/clock.js';
import { createRequireRole } from '../../middleware/auth.js';
import type { GlossarySource, TranslationService } from '../../translation/index.js';
import { createContentTranslationsController } from './content-translations.controller.js';
import { FreeTextTranslator } from './content-translations.free-text.js';
import { MachinePrefill } from './content-translations.prefill.js';
import { createContentTranslationsRouter } from './content-translations.routes.js';
import { ContentTranslationsService } from './content-translations.service.js';

interface ContentTranslationsModuleDeps {
  db: Database;
  clock: Clock;
  translation: TranslationService;
  glossary: GlossarySource;
  requireAuth: RequestHandler;
}

export function createContentTranslationsModule({
  db,
  clock,
  translation,
  glossary,
  requireAuth,
}: ContentTranslationsModuleDeps) {
  const service = new ContentTranslationsService(translation, glossary);
  const router = createContentTranslationsRouter({
    controller: createContentTranslationsController(service),
    requireAuth,
    requireAdmin: createRequireRole('admin'),
  });
  return {
    router,
    service,
    freeText: new FreeTextTranslator(db, translation, clock, { glossary }),
    prefill: new MachinePrefill(db, translation, glossary),
  };
}
