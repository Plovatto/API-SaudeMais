import { Router, type RequestHandler } from 'express';
import { forbiddenResponse } from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { guarded } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import type { DoctorInsightsController } from './doctor-insights.controller.js';
import { doctorInsightsSchema, insightsQuery } from './doctor-insights.model.js';

const path = '/api/doctor/insights';

documentOperation({
  method: 'get',
  path,
  operationId: 'getDoctorInsights',
  tag: tags.doctor.name,
  summary: 'View the doctor insights',
  description:
    'Insights on the appointments of the signed-in doctor over the last `days` full days (7, 30 or 90, ending yesterday in the São Paulo time zone), with the same figures for the previous period of the same length for the variations and a daily series for the sparklines: completed, no-show rate (no-shows over completed plus no-shows), cancellation rate overall and by who cancelled (patient or doctor), median time between the request and the confirmation, schedule occupancy (occupied slots over the slots offered by the current weekly schedule, excluding days off) and new and returning patients. Appointments count on the day they start. The offered slots use the current weekly schedule, because past schedule changes are not stored. Limit: 60 requests per minute per IP.',
  query: insightsQuery,
  success: { status: 200, description: 'Insights for the period.', schema: doctorInsightsSchema },
  errors: { 403: forbiddenResponse },
});

interface DoctorInsightsRouterDeps {
  controller: DoctorInsightsController;
  requireAuth: RequestHandler;
  requireDoctor: RequestHandler;
}

export function createDoctorInsightsRouter({ controller, requireAuth, requireDoctor }: DoctorInsightsRouterDeps): Router {
  const router = Router();
  router.get(path, limitRequests(60), ...guarded(requireAuth, requireDoctor), controller.insights);
  return router;
}
