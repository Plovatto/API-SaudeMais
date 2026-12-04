import { Router, type RequestHandler } from 'express';
import { forbiddenResponse } from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { guarded } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import type { IcdCodesController } from './icd-codes.controller.js';
import { ICD10_VERSION } from './icd-codes.catalog.js';
import { ICD_PAGE_SIZE, icdCodePageSchema, icdSearchQuery } from './icd-codes.model.js';

const path = '/api/icd-codes';

documentOperation({
  method: 'get',
  path,
  operationId: 'searchIcdCodes',
  tag: tags.doctor.name,
  summary: 'Search ICD-10 codes',
  description: `Searches the official DATASUS ICD-10 list (version \`${ICD10_VERSION}\`, categories and subcategories) by the start of the code or by part of the official Portuguese name, ignoring accents and letter case. The exact code comes first, then the codes that start with the text and finally the names that contain it, in code order. The names are returned in the request language: the official Portuguese ones for \`pt\` and a cached machine translation for \`en\` (the original is returned if the translation is unavailable). Up to ${ICD_PAGE_SIZE} items per page. Limit: 60 requests per minute per IP.`,
  query: icdSearchQuery,
  success: { status: 200, description: 'Page of codes.', schema: icdCodePageSchema },
  errors: { 403: forbiddenResponse },
});

interface IcdCodesRouterDeps {
  controller: IcdCodesController;
  requireAuth: RequestHandler;
  requireDoctor: RequestHandler;
}

export function createIcdCodesRouter({ controller, requireAuth, requireDoctor }: IcdCodesRouterDeps): Router {
  const router = Router();
  router.get(path, limitRequests(60), ...guarded(requireAuth, requireDoctor), controller.search);
  return router;
}
