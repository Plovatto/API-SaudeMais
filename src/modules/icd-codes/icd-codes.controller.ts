import type { RequestHandler } from 'express';
import { icdSearchQuery } from './icd-codes.model.js';
import type { IcdCodesService } from './icd-codes.service.js';

export function createIcdCodesController(service: IcdCodesService) {
  return {
    search: (async (req, res) => {
      res.json(await service.search(icdSearchQuery.parse(req.query)));
    }) satisfies RequestHandler,
  };
}

export type IcdCodesController = ReturnType<typeof createIcdCodesController>;
