import { Router, type RequestHandler } from 'express';
import { forbiddenResponse } from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { noStore } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import { auditLogPageSchema, auditLogsQuery, DEFAULT_AUDIT_PAGE, MAX_AUDIT_PAGE } from './admin-audit.model.js';
import type { AdminAuditService } from './admin-audit.service.js';

documentOperation({
  method: 'get',
  path: '/api/admin/audit-logs',
  operationId: 'adminListAuditLogs',
  tag: tags.administration.name,
  summary: 'Query the audit log',
  description: `Lists, newest first, what administrators, integrations and routines did: changes to accounts, doctor profiles, catalog, policy, integration keys and reading of results. Each record carries the account that acted (\`actor\`, null for routines, integrations and accounts that no longer exist), the \`action\`, the affected item and the \`metadata\` with the changed fields, never passwords or keys. Filters: \`from\` and \`to\` (days in São Paulo time, the last one inclusive), \`action\` (from the action catalog), \`actorId\`, \`entityType\` and \`entityId\`. Pagination is cursor-based, stable even with new records: send the \`nextCursor\` of the previous response in \`cursor\` until it comes back null. Returns ${DEFAULT_AUDIT_PAGE} records by default and up to ${MAX_AUDIT_PAGE} with \`limit\`. Records are deleted after the retention period defined in the policy (\`auditRetentionDays\`). Limit: 60 requests per minute per IP.`,
  query: auditLogsQuery,
  success: { status: 200, description: 'Page of audit log records.', schema: auditLogPageSchema },
  errors: { 403: forbiddenResponse },
});

interface AdminAuditRouterDeps {
  service: AdminAuditService;
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
}

export function createAdminAuditRouter({ service, requireAuth, requireAdmin }: AdminAuditRouterDeps): Router {
  const auditLimit = limitRequests(60);
  const adminOnly = [noStore, requireAuth, requireAdmin];
  const router = Router();
  router.get('/api/admin/audit-logs', auditLimit, ...adminOnly, (async (req, res) => {
    res.json(await service.page(auditLogsQuery.parse(req.query)));
  }) satisfies RequestHandler);
  return router;
}
