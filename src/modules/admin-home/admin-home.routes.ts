import { Router, type RequestHandler } from 'express';
import { forbiddenResponse } from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { guarded } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import { adminHomeSchema } from './admin-home.model.js';
import type { AdminHomeService } from './admin-home.service.js';

documentOperation({
  method: 'get',
  path: '/api/admin/home',
  operationId: 'getAdminHome',
  tag: tags.administration.name,
  summary: 'View the dashboard figures',
  description:
    'Administrator dashboard counts: patients and doctors with an active account and appointments of the current day in São Paulo time. Deactivated accounts are not included. Limit: 120 requests per minute per IP.',
  success: { status: 200, description: 'Dashboard figures.', schema: adminHomeSchema },
  errors: { 403: forbiddenResponse },
});

interface AdminHomeRouterDeps {
  service: AdminHomeService;
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
}

export function createAdminHomeRouter({ service, requireAuth, requireAdmin }: AdminHomeRouterDeps): Router {
  const homeLimit = limitRequests(120);
  const summary: RequestHandler = async (_req, res) => {
    res.json(await service.summary());
  };
  const router = Router();
  router.get('/api/admin/home', homeLimit, ...guarded(requireAuth, requireAdmin), summary);
  return router;
}
