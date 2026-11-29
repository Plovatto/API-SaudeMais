import type { RequestHandler } from 'express';
import { authOf } from '../../middleware/auth.js';
import { insightsQuery } from './doctor-insights.model.js';
import type { DoctorInsightsService } from './doctor-insights.service.js';

export function createDoctorInsightsController(service: DoctorInsightsService) {
  return {
    insights: (async (req, res) => {
      res.json(await service.insights(authOf(req).user.id, insightsQuery.parse(req.query)));
    }) satisfies RequestHandler,
  };
}

export type DoctorInsightsController = ReturnType<typeof createDoctorInsightsController>;
