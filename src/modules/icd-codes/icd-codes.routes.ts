import { Router, type RequestHandler } from 'express';
import { forbiddenResponse } from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { noStore } from '../../middleware/auth.js';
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
  summary: 'Buscar códigos CID-10',
  description: `Busca na lista oficial CID-10 do DATASUS (versão \`${ICD10_VERSION}\`, categorias e subcategorias) pelo começo do código ou por parte do nome, sem distinguir acentos nem maiúsculas. O código exato vem primeiro, depois os códigos que começam pelo texto e por fim os nomes que o contêm, em ordem de código. Os nomes são os oficiais em português nos dois idiomas, para não arriscar uma tradução automática de termos clínicos. Até ${ICD_PAGE_SIZE} itens por página. Limite: 60 requisições por minuto por IP.`,
  query: icdSearchQuery,
  success: { status: 200, description: 'Página de códigos.', schema: icdCodePageSchema },
  errors: { 403: forbiddenResponse },
});

interface IcdCodesRouterDeps {
  controller: IcdCodesController;
  requireAuth: RequestHandler;
  requireDoctor: RequestHandler;
}

export function createIcdCodesRouter({ controller, requireAuth, requireDoctor }: IcdCodesRouterDeps): Router {
  const router = Router();
  router.get(path, limitRequests(60), noStore, requireAuth, requireDoctor, controller.search);
  return router;
}
