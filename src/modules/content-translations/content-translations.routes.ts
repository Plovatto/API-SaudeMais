import { Router, type RequestHandler } from 'express';
import { forbiddenResponse } from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { guarded } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import type { ContentTranslationsController } from './content-translations.controller.js';
import { suggestTranslationSchema, translationSuggestionSchema } from './content-translations.model.js';

const suggestPath = '/api/admin/translations/suggest';
const SUGGESTIONS_PER_MINUTE = 30;

documentOperation({
  method: 'post',
  path: suggestPath,
  operationId: 'adminSuggestTranslation',
  tag: tags.administration.name,
  summary: 'Suggest a translation',
  description: `Translates the text automatically, on the server itself (no text leaves it), for the administrator to review before saving it as a catalog or announcement translation. Saves nothing. Responds \`text: null\` when machine translation is turned off, the language was not detected or the text is already in the requested language. Limit: ${SUGGESTIONS_PER_MINUTE} requests per minute per IP.`,
  body: suggestTranslationSchema,
  success: { status: 200, description: 'Translation suggestion.', schema: translationSuggestionSchema },
  errors: { 403: forbiddenResponse },
});

interface ContentTranslationsRouterDeps {
  controller: ContentTranslationsController;
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
}

export function createContentTranslationsRouter({
  controller,
  requireAuth,
  requireAdmin,
}: ContentTranslationsRouterDeps): Router {
  const router = Router();
  router.post(suggestPath, ...guarded(requireAuth, requireAdmin), limitRequests(SUGGESTIONS_PER_MINUTE), controller.suggest);
  return router;
}
