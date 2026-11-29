import type { RequestHandler } from 'express';
import { idParams } from '../../lib/params.js';
import { authOf } from '../../middleware/auth.js';
import { rateVisitSchema } from './visit-ratings.model.js';
import type { VisitRatingsService } from './visit-ratings.service.js';

export function createVisitRatingsController(service: VisitRatingsService) {
  return {
    rate: (async (req, res) => {
      const { id } = idParams.parse(req.params);
      res.status(201).json(await service.rate(authOf(req).user.id, id, rateVisitSchema.parse(req.body)));
    }) satisfies RequestHandler,
  };
}

export type VisitRatingsController = ReturnType<typeof createVisitRatingsController>;
