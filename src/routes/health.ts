import { Router } from 'express';
import { z } from 'zod';
import { documentOperation } from '../docs/operation.js';
import { publicSecurity, registry } from '../docs/registry.js';
import { tags } from '../docs/tags.js';

const healthResponseSchema = registry.register(
  'HealthResponse',
  z.object({ status: z.literal('ok') }).openapi({ example: { status: 'ok' } }),
);

documentOperation({
  method: 'get',
  path: '/health',
  operationId: 'getHealth',
  tag: tags.system.name,
  summary: 'Check that the server is up',
  description:
    'Answers without querying the database, so that periodic checks do not wake the database when it is suspended for inactivity.',
  auth: publicSecurity,
  rateLimited: false,
  success: { status: 200, description: 'Server is up.', schema: healthResponseSchema },
});

export function createHealthRouter(): Router {
  const router = Router();
  router.get('/health', (_req, res) => {
    res.status(200).json({ status: 'ok' });
  });
  return router;
}
