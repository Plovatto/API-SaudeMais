import { Router, type RequestHandler } from 'express';
import { MAX_GLOSSARY_ENTRIES } from '../../database/schema/translation-glossary.js';
import { INVALID_DATA_MESSAGE } from '../../lib/app-error.js';
import { conflictResponse, errorResponse, forbiddenResponse, notFoundResponse } from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { idParams } from '../../lib/params.js';
import { noStore } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import type { TranslationGlossaryController } from './translation-glossary.controller.js';
import {
  entryNotFound,
  GLOSSARY_LIMIT_CODE,
  glossaryLimit,
  reactivateWithTerms,
  uniqueConflicts,
} from './translation-glossary.messages.js';
import {
  createGlossaryEntrySchema,
  glossaryItemSchema,
  glossaryPageQuery,
  glossaryPageSchema,
  updateGlossaryEntrySchema,
} from './translation-glossary.model.js';

const adminPath = '/api/admin/translation-glossary';
const missing = { 404: notFoundResponse(entryNotFound), 403: forbiddenResponse };
const termConflict = conflictResponse(uniqueConflicts.translation_glossary_terms_language_folded_key);
const effectNote =
  ' A tradução automática passa a usar o glossário novo na hora neste servidor e em até 10 segundos nos demais; as traduções automáticas guardadas que usam os termos afetados são refeitas na próxima leitura. As traduções revisadas não mudam.';

documentOperation({
  method: 'get',
  path: adminPath,
  operationId: 'adminListGlossary',
  tag: tags.administration.name,
  summary: 'Listar o glossário de tradução',
  description:
    'Lista paginada do glossário médico usado pela tradução automática, em ordem alfabética do termo em português: os termos padrão do código (`built_in`), os padrão alterados ou desativados (`override`), os criados pelo administrador (`custom`) e alterações de termos padrão que não existem mais (`orphaned`, ignoradas). `search` procura em todos os termos, sem distinguir acentos nem maiúsculas. Limite: 120 requisições por minuto por IP.',
  query: glossaryPageQuery,
  success: { status: 200, description: 'Página do glossário.', schema: glossaryPageSchema },
  errors: { 403: forbiddenResponse },
});

documentOperation({
  method: 'post',
  path: adminPath,
  operationId: 'adminCreateGlossaryEntry',
  tag: tags.administration.name,
  summary: 'Criar, alterar ou desativar termo do glossário',
  description: `Sem \`builtInKey\`, cria um termo novo. Com \`builtInKey\`, substitui o termo padrão pelos termos enviados ou, com \`active: false\` e sem \`terms\`, desativa o termo padrão. Um termo do administrador igual a um termo padrão no mesmo idioma tem prioridade. Cada termo só pode aparecer em um item do administrador por idioma (\`TERM_TAKEN\`). O glossário aceita até ${MAX_GLOSSARY_ENTRIES} itens do administrador (\`${GLOSSARY_LIMIT_CODE}\`). Registra \`translation_glossary.created\` na auditoria.${effectNote} Limite: 60 requisições por minuto por IP.`,
  body: createGlossaryEntrySchema,
  success: { status: 201, description: 'Item criado.', schema: glossaryItemSchema },
  errors: {
    403: forbiddenResponse,
    409: conflictResponse(
      uniqueConflicts.translation_glossary_terms_language_folded_key,
      uniqueConflicts.translation_glossary_entries_built_in_key_key,
    ),
    422: errorResponse(`Limite de itens atingido (\`${GLOSSARY_LIMIT_CODE}\`) ou termo padrão inexistente (\`UNKNOWN_BUILT_IN\`, com \`fields.builtInKey\`).`, {
      message: glossaryLimit,
      code: GLOSSARY_LIMIT_CODE,
    }),
  },
});

documentOperation({
  method: 'patch',
  path: `${adminPath}/{id}`,
  operationId: 'adminUpdateGlossaryEntry',
  tag: tags.administration.name,
  summary: 'Alterar item do glossário',
  description: `Altera só os campos enviados; \`terms\` substitui todos os termos. Desativar a alteração de um termo padrão desativa o termo padrão e apaga os termos dela; reativá-la exige \`terms\`. Registra \`translation_glossary.updated\` na auditoria.${effectNote} Limite: 60 requisições por minuto por IP.`,
  params: idParams,
  body: updateGlossaryEntrySchema,
  success: { status: 200, description: 'Item atualizado.', schema: glossaryItemSchema },
  errors: {
    ...missing,
    400: errorResponse(
      'Dados inválidos (`VALIDATION_ERROR`): sem `active` nem `terms`, termos inválidos, reativação sem `terms` ou termos numa alteração desativada sem `active: true`.',
      { message: INVALID_DATA_MESSAGE, code: 'VALIDATION_ERROR', fields: { terms: reactivateWithTerms } },
    ),
    409: termConflict,
  },
});

documentOperation({
  method: 'delete',
  path: `${adminPath}/{id}`,
  operationId: 'adminDeleteGlossaryEntry',
  tag: tags.administration.name,
  summary: 'Apagar item do glossário',
  description: `Apaga o item do administrador; apagar a alteração de um termo padrão volta a usar o termo padrão. Registra \`translation_glossary.deleted\` na auditoria.${effectNote} Limite: 60 requisições por minuto por IP.`,
  params: idParams,
  success: { status: 204, description: 'Item apagado.' },
  errors: missing,
});

interface TranslationGlossaryRouterDeps {
  controller: TranslationGlossaryController;
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
}

export function createTranslationGlossaryRouter({
  controller,
  requireAuth,
  requireAdmin,
}: TranslationGlossaryRouterDeps): Router {
  const adminRead = [limitRequests(120), noStore, requireAuth, requireAdmin];
  const adminWrite = [limitRequests(60), noStore, requireAuth, requireAdmin];
  const router = Router();
  router.get(adminPath, ...adminRead, controller.page);
  router.post(adminPath, ...adminWrite, controller.create);
  router.patch(`${adminPath}/:id`, ...adminWrite, controller.update);
  router.delete(`${adminPath}/:id`, ...adminWrite, controller.remove);
  return router;
}
