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
  ' Machine translation starts using the new glossary immediately on this server and within 10 seconds on the others; stored machine translations that use the affected terms are redone on the next read. Reviewed translations do not change.';

documentOperation({
  method: 'get',
  path: adminPath,
  operationId: 'adminListGlossary',
  tag: tags.administration.name,
  summary: 'List the translation glossary',
  description:
    'Paginated list of the medical glossary used by machine translation, in alphabetical order of the Portuguese term: the built-in terms from the code (`built_in`), built-in terms that were changed or disabled (`override`), those created by the administrator (`custom`) and changes to built-in terms that no longer exist (`orphaned`, ignored). `search` looks in all terms, ignoring accents and case. Limit: 120 requests per minute per IP.',
  query: glossaryPageQuery,
  success: { status: 200, description: 'Glossary page.', schema: glossaryPageSchema },
  errors: { 403: forbiddenResponse },
});

documentOperation({
  method: 'post',
  path: adminPath,
  operationId: 'adminCreateGlossaryEntry',
  tag: tags.administration.name,
  summary: 'Create, change or disable a glossary term',
  description: `Without \`builtInKey\`, creates a new term. With \`builtInKey\`, replaces the built-in term with the terms sent or, with \`active: false\` and no \`terms\`, disables the built-in term. An administrator term equal to a built-in term in the same language takes priority. Each term can appear in only one administrator entry per language (\`TERM_TAKEN\`). The glossary accepts up to ${MAX_GLOSSARY_ENTRIES} administrator entries (\`${GLOSSARY_LIMIT_CODE}\`). Records \`translation_glossary.created\` in the audit log.${effectNote} Limit: 60 requests per minute per IP.`,
  body: createGlossaryEntrySchema,
  success: { status: 201, description: 'Entry created.', schema: glossaryItemSchema },
  errors: {
    403: forbiddenResponse,
    409: conflictResponse(
      uniqueConflicts.translation_glossary_terms_language_folded_key,
      uniqueConflicts.translation_glossary_entries_built_in_key_key,
    ),
    422: errorResponse(`Entry limit reached (\`${GLOSSARY_LIMIT_CODE}\`) or nonexistent built-in term (\`UNKNOWN_BUILT_IN\`, with \`fields.builtInKey\`).`, {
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
  summary: 'Update a glossary entry',
  description: `Changes only the fields sent; \`terms\` replaces all terms. Disabling the change to a built-in term disables the built-in term and erases its terms; re-enabling it requires \`terms\`. Records \`translation_glossary.updated\` in the audit log.${effectNote} Limit: 60 requests per minute per IP.`,
  params: idParams,
  body: updateGlossaryEntrySchema,
  success: { status: 200, description: 'Entry updated.', schema: glossaryItemSchema },
  errors: {
    ...missing,
    400: errorResponse(
      'Invalid data (`VALIDATION_ERROR`): neither `active` nor `terms`, invalid terms, re-enabling without `terms`, or terms on a disabled change without `active: true`.',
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
  summary: 'Delete a glossary entry',
  description: `Deletes the administrator entry; deleting the change to a built-in term goes back to using the built-in term. Records \`translation_glossary.deleted\` in the audit log.${effectNote} Limit: 60 requests per minute per IP.`,
  params: idParams,
  success: { status: 204, description: 'Entry deleted.' },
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
