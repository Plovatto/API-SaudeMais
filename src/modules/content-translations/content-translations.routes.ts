import { Router, type RequestHandler } from 'express';
import { forbiddenResponse } from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { noStore } from '../../middleware/auth.js';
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
  summary: 'Sugerir tradução',
  description: `Traduz o texto automaticamente, no próprio servidor (nenhum texto sai dele), para o administrador revisar antes de salvar como tradução de catálogo ou comunicado. Não grava nada. Responde \`text: null\` quando a tradução automática está desligada, o idioma não foi detectado ou o texto já está no idioma pedido. Limite: ${SUGGESTIONS_PER_MINUTE} requisições por minuto por IP.`,
  body: suggestTranslationSchema,
  success: { status: 200, description: 'Sugestão de tradução.', schema: translationSuggestionSchema },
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
  router.post(suggestPath, noStore, requireAuth, requireAdmin, limitRequests(SUGGESTIONS_PER_MINUTE), controller.suggest);
  return router;
}
