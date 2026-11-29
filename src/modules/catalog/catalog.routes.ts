import type { ResponseConfig } from '@asteasolutions/zod-to-openapi';
import { idParams } from '../../lib/params.js';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { MAX_ACTIVE_CATALOG_ITEMS, MAX_ACTIVE_LIMIT } from '../../database/schema/catalog.js';
import {
  conflictResponse,
  errorResponse,
  exampleRestrictedResponse,
  forbiddenResponse,
  notFoundResponse,
} from '../../docs/common-schemas.js';
import { documentOperation, type OperationDoc } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { noStore } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import type { CatalogController } from './catalog.controller.js';
import {
  CATALOG_LIMIT_CODE,
  capacityInUse,
  catalogLimitMessages,
  councilInUse,
  examTypeInactive,
  inUse,
  notFoundMessages,
  uniqueConflicts,
  type CatalogEntity,
} from './catalog.messages.js';
import {
  adminExamTypeSchema,
  adminSpecialtySchema,
  adminUnitSchema,
  catalogPageQuery,
  createExamTypeSchema,
  createSpecialtySchema,
  createUnitSchema,
  examOfferSchema,
  examTypePageSchema,
  examTypeSchema,
  offerParams,
  policyInputSchema,
  policySchema,
  saveOfferSchema,
  specialtyPageSchema,
  specialtySchema,
  unitPageSchema,
  unitSchema,
  unitsQuery,
  updateExamTypeSchema,
  updateSpecialtySchema,
  updateUnitSchema,
} from './catalog.model.js';

const notFoundOf = (entity: CatalogEntity) => notFoundResponse(notFoundMessages[entity]);

const specialtyConflict = conflictResponse(uniqueConflicts.specialties_name_key, councilInUse);
const unitConflict = conflictResponse(uniqueConflicts.units_name_key);
const examTypeConflict = conflictResponse(uniqueConflicts.exam_types_code_key, uniqueConflicts.exam_types_name_key);
const limitResponse = (entity: CatalogEntity) =>
  errorResponse(`Limite de itens ativos do cadastro atingido (\`${CATALOG_LIMIT_CODE}\`).`, {
    message: catalogLimitMessages[entity],
    code: CATALOG_LIMIT_CODE,
  });
const limitNote = ` Cada cadastro aceita no máximo ${MAX_ACTIVE_CATALOG_ITEMS} itens ativos; acima disso, criar ou reativar é recusado (\`${CATALOG_LIMIT_CODE}\`).`;
const deactivationNote =
  ' Desativar é recusado (`IN_USE`) enquanto houver agendamento futuro ativo ligado ao cadastro.';

interface Operation extends Omit<OperationDoc, 'tag' | 'errors' | 'success'> {
  method: 'get' | 'post' | 'patch' | 'put';
  admin?: boolean;
  entity?: CatalogEntity;
  success: { status: 200 | 201; description: string; schema: z.ZodType };
  conflict?: ResponseConfig;
  restricted?: boolean;
  limited?: boolean;
}

function document({ admin = true, entity = 'unit', conflict, restricted, limited, ...operation }: Operation) {
  documentOperation({
    ...operation,
    tag: admin ? tags.administration.name : tags.catalog.name,
    errors: {
      ...(admin && { 403: restricted ? exampleRestrictedResponse : forbiddenResponse }),
      ...(operation.params && { 404: notFoundOf(entity) }),
      ...(conflict && { 409: conflict }),
      ...(limited && { 422: limitResponse(entity) }),
    },
  });
}

const localeNote =
  ' Nomes e orientações vêm no idioma da requisição (`Accept-Language`): a tradução revisada quando existe, senão o texto original.';
const pageNote = `Lista paginada, em ordem alfabética no idioma da requisição, incluindo os inativos. \`search\` procura no nome original e nas traduções revisadas. Cada item traz \`sourceLocale\`, os textos em cada idioma (\`translations\`) e as traduções desatualizadas (\`staleTranslations\`).${localeNote}`;
const writeNote =
  ' Os textos traduzíveis enviados nos campos principais valem para o idioma da requisição; `translations` traz os revisados dos demais idiomas. Num cadastro criado em outro idioma, os campos principais gravam a tradução revisada do idioma da requisição, e o original só muda por `translations`. Ao mudar o original, as traduções revisadas continuam valendo, mas aparecem em `staleTranslations` até serem salvas de novo.';

document({
  method: 'get',
  path: '/api/specialties',
  operationId: 'listSpecialties',
  admin: false,
  summary: 'Listar especialidades ativas',
  description: `Especialidades disponíveis para agendar, em ordem alfabética.${localeNote}`,
  success: { status: 200, description: 'Especialidades ativas.', schema: z.array(specialtySchema) },
});
document({
  method: 'get',
  path: '/api/units',
  operationId: 'listUnits',
  admin: false,
  summary: 'Listar unidades ativas',
  description: `Unidades ativas com os horários. Com \`examTypeId\`, só as que oferecem o exame no momento. Endereço e telefone nunca são traduzidos.${localeNote}`,
  query: unitsQuery,
  success: { status: 200, description: 'Unidades ativas.', schema: z.array(unitSchema) },
});
document({
  method: 'get',
  path: '/api/exam-types',
  operationId: 'listExamTypes',
  admin: false,
  summary: 'Listar tipos de exame ativos',
  description: `Exames disponíveis para agendar, com duração e orientações de preparo.${localeNote}`,
  success: { status: 200, description: 'Tipos de exame ativos.', schema: z.array(examTypeSchema) },
});
document({
  method: 'get',
  path: '/api/admin/specialties',
  operationId: 'adminListSpecialties',
  summary: 'Listar especialidades',
  description: pageNote,
  query: catalogPageQuery,
  success: { status: 200, description: 'Página de especialidades.', schema: specialtyPageSchema },
});
document({
  method: 'post',
  path: '/api/admin/specialties',
  operationId: 'adminCreateSpecialty',
  summary: 'Criar especialidade',
  description:
    'Cria uma especialidade ativa com o conselho e a duração padrão da consulta (30 minutos se omitida). O idioma da requisição vira o idioma original.' +
    writeNote +
    limitNote,
  entity: 'specialty',
  limited: true,
  body: createSpecialtySchema,
  success: { status: 201, description: 'Especialidade criada.', schema: adminSpecialtySchema },
  conflict: specialtyConflict,
});
document({
  method: 'patch',
  path: '/api/admin/specialties/{id}',
  operationId: 'adminUpdateSpecialty',
  summary: 'Alterar ou ativar e desativar especialidade',
  description: `Altera só os campos enviados. A nova duração vale para agendamentos futuros criados depois da mudança.${writeNote}${deactivationNote}${limitNote}`,
  params: idParams,
  entity: 'specialty',
  limited: true,
  body: updateSpecialtySchema,
  success: { status: 200, description: 'Especialidade atualizada.', schema: adminSpecialtySchema },
  conflict: conflictResponse(uniqueConflicts.specialties_name_key, councilInUse, inUse),
  restricted: true,
});
document({
  method: 'get',
  path: '/api/admin/units',
  operationId: 'adminListUnits',
  summary: 'Listar unidades',
  description: pageNote,
  query: catalogPageQuery,
  success: { status: 200, description: 'Página de unidades.', schema: unitPageSchema },
});
document({
  method: 'post',
  path: '/api/admin/units',
  operationId: 'adminCreateUnit',
  summary: 'Criar unidade',
  description:
    'Cria uma unidade ativa com endereço, telefone e o horário de cada dia em que abre. O idioma da requisição vira o idioma original.' +
    writeNote +
    limitNote,
  limited: true,
  body: createUnitSchema,
  success: { status: 201, description: 'Unidade criada.', schema: adminUnitSchema },
  conflict: unitConflict,
});
document({
  method: 'patch',
  path: '/api/admin/units/{id}',
  operationId: 'adminUpdateUnit',
  summary: 'Alterar ou ativar e desativar unidade',
  description: `Altera só os campos enviados. \`hours\`, quando enviado, substitui todos os horários da unidade.${writeNote}${deactivationNote}${limitNote}`,
  params: idParams,
  limited: true,
  body: updateUnitSchema,
  success: { status: 200, description: 'Unidade atualizada.', schema: adminUnitSchema },
  conflict: conflictResponse(uniqueConflicts.units_name_key, inUse),
  restricted: true,
});
document({
  method: 'get',
  path: '/api/admin/exam-types',
  operationId: 'adminListExamTypes',
  summary: 'Listar tipos de exame',
  description: pageNote,
  query: catalogPageQuery,
  success: { status: 200, description: 'Página de tipos de exame.', schema: examTypePageSchema },
});
document({
  method: 'post',
  path: '/api/admin/exam-types',
  operationId: 'adminCreateExamType',
  summary: 'Criar tipo de exame',
  description:
    'Cria um tipo de exame ativo, laboratorial ou de imagem, com código estável, duração e preparo. O idioma da requisição vira o idioma original.' +
    writeNote +
    limitNote,
  entity: 'exam_type',
  limited: true,
  body: createExamTypeSchema,
  success: { status: 201, description: 'Tipo de exame criado.', schema: adminExamTypeSchema },
  conflict: examTypeConflict,
});
document({
  method: 'patch',
  path: '/api/admin/exam-types/{id}',
  operationId: 'adminUpdateExamType',
  summary: 'Alterar ou ativar e desativar tipo de exame',
  description: `Altera só os campos enviados. Apagar o preparo (\`preparationNotes: null\` no idioma original) apaga também as traduções dele.${writeNote}${deactivationNote}${limitNote}`,
  params: idParams,
  entity: 'exam_type',
  limited: true,
  body: updateExamTypeSchema,
  success: { status: 200, description: 'Tipo de exame atualizado.', schema: adminExamTypeSchema },
  conflict: conflictResponse(uniqueConflicts.exam_types_code_key, uniqueConflicts.exam_types_name_key, inUse),
});
document({
  method: 'get',
  path: '/api/admin/units/{id}/exam-offers',
  operationId: 'adminListExamOffers',
  summary: 'Listar exames oferecidos pela unidade',
  description: 'Exames que a unidade faz, com a capacidade por horário e se a oferta está ativa. O nome do exame vem no idioma da requisição.',
  params: idParams,
  success: { status: 200, description: 'Ofertas da unidade.', schema: z.array(examOfferSchema) },
});
document({
  method: 'put',
  path: '/api/admin/units/{id}/exam-offers/{examTypeId}',
  operationId: 'adminSaveExamOffer',
  summary: 'Oferecer um exame na unidade',
  description:
    'Cria ou altera a oferta do exame na unidade. Um tipo de exame inativo só pode ter oferta inativa. Desativar a oferta é recusado (`IN_USE`) enquanto houver exame futuro ativo nela, e reduzir `capacityPerSlot` também é recusado (`IN_USE`) quando algum exame confirmado que ainda não terminou ocupa um lugar acima da nova capacidade. Devolve todas as ofertas da unidade.',
  params: offerParams,
  body: saveOfferSchema,
  success: { status: 200, description: 'Ofertas da unidade.', schema: z.array(examOfferSchema) },
  conflict: conflictResponse(examTypeInactive, inUse, capacityInUse),
});
document({
  method: 'get',
  path: '/api/admin/policy',
  operationId: 'adminGetPolicy',
  summary: 'Ver a política de agendamento',
  description:
    'Janelas de cancelamento tardio, limite de reagendamentos, horizonte, antecedência mínima e limites de agendamentos ativos futuros por paciente (total, consultas e exames), além das rotinas automáticas: antecedência do lembrete por e-mail, prazo para concluir consultas sem desfecho e retenção de notificações e de registros de auditoria. Os limites de segurança, como tentativas de login e de redefinição de senha, ficam fixos no código e não aparecem aqui.',
  success: { status: 200, description: 'Política em vigor.', schema: policySchema },
});
document({
  method: 'put',
  path: '/api/admin/policy',
  operationId: 'adminUpdatePolicy',
  summary: 'Alterar a política de agendamento',
  description: `Substitui todos os valores da política e registra \`policy.updated\` na auditoria. Vale para as próximas ações de pacientes e médicos: baixar um limite de agendamentos ativos não cancela nada, só impede novos agendamentos enquanto o paciente estiver no limite. Cada limite de agendamentos ativos fica entre 1 e ${MAX_ACTIVE_LIMIT}. O limite por tipo e o limite total valem juntos, então o menor dos dois é o que bloqueia primeiro. As rotinas valem a partir da próxima execução: reduzir a retenção apaga na limpeza seguinte o que ficar mais antigo que o novo prazo, e os registros de auditoria só são apagados depois de \`auditRetentionDays\` dias.`,
  body: policyInputSchema,
  success: { status: 200, description: 'Política atualizada.', schema: policySchema },
});

interface CatalogRouterDeps {
  controller: CatalogController;
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
}

export function createCatalogRouter({ controller, requireAuth, requireAdmin }: CatalogRouterDeps): Router {
  const readLimit = limitRequests(120);
  const adminLimit = limitRequests(120);
  const adminOnly = [noStore, requireAuth, requireAdmin];

  const router = Router();
  router.get('/api/specialties', readLimit, requireAuth, controller.activeSpecialties);
  router.get('/api/units', readLimit, requireAuth, controller.activeUnits);
  router.get('/api/exam-types', readLimit, requireAuth, controller.activeExamTypes);
  router.get('/api/admin/specialties', adminLimit, ...adminOnly, controller.specialtyPage);
  router.post('/api/admin/specialties', adminLimit, ...adminOnly, controller.createSpecialty);
  router.patch('/api/admin/specialties/:id', adminLimit, ...adminOnly, controller.updateSpecialty);
  router.get('/api/admin/units', adminLimit, ...adminOnly, controller.unitPage);
  router.post('/api/admin/units', adminLimit, ...adminOnly, controller.createUnit);
  router.patch('/api/admin/units/:id', adminLimit, ...adminOnly, controller.updateUnit);
  router.get('/api/admin/exam-types', adminLimit, ...adminOnly, controller.examTypePage);
  router.post('/api/admin/exam-types', adminLimit, ...adminOnly, controller.createExamType);
  router.patch('/api/admin/exam-types/:id', adminLimit, ...adminOnly, controller.updateExamType);
  router.get('/api/admin/units/:id/exam-offers', adminLimit, ...adminOnly, controller.offers);
  router.put('/api/admin/units/:id/exam-offers/:examTypeId', adminLimit, ...adminOnly, controller.saveOffer);
  router.get('/api/admin/policy', adminLimit, ...adminOnly, controller.policy);
  router.put('/api/admin/policy', adminLimit, ...adminOnly, controller.savePolicy);
  return router;
}
