import type { RequestHandler } from 'express';
import { idParams } from '../../lib/params.js';
import { actorOf } from '../../middleware/auth.js';
import { createGlossaryEntrySchema, glossaryPageQuery, updateGlossaryEntrySchema } from './translation-glossary.model.js';
import type { TranslationGlossaryService } from './translation-glossary.service.js';

export function createTranslationGlossaryController(service: TranslationGlossaryService) {
  return {
    page: (async (req, res) => {
      res.json(await service.page(glossaryPageQuery.parse(req.query)));
    }) satisfies RequestHandler,
    create: (async (req, res) => {
      res.status(201).json(await service.create(actorOf(req), createGlossaryEntrySchema.parse(req.body)));
    }) satisfies RequestHandler,
    update: (async (req, res) => {
      const { id } = idParams.parse(req.params);
      res.json(await service.update(actorOf(req), id, updateGlossaryEntrySchema.parse(req.body)));
    }) satisfies RequestHandler,
    remove: (async (req, res) => {
      await service.remove(actorOf(req), idParams.parse(req.params).id);
      res.status(204).end();
    }) satisfies RequestHandler,
  };
}

export type TranslationGlossaryController = ReturnType<typeof createTranslationGlossaryController>;
