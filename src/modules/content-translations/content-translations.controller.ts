import type { RequestHandler } from 'express';
import { suggestTranslationSchema } from './content-translations.model.js';
import type { ContentTranslationsService } from './content-translations.service.js';

export function createContentTranslationsController(service: ContentTranslationsService) {
  return {
    suggest: (async (req, res) => {
      res.json(await service.suggest(suggestTranslationSchema.parse(req.body)));
    }) satisfies RequestHandler,
  };
}

export type ContentTranslationsController = ReturnType<typeof createContentTranslationsController>;
