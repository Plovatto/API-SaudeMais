import { Router, type RequestHandler } from 'express';
import { forbiddenResponse, notFoundResponse } from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { idParams } from '../../lib/params.js';
import { noStore } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import type { AnnouncementsController } from './announcements.controller.js';
import { announcementNotFound } from './announcements.messages.js';
import {
  announcementPageSchema,
  announcementReachResultSchema,
  announcementReachSchema,
  announcementSchema,
  announcementsQuery,
  createAnnouncementSchema,
  MAX_VISIBLE_ANNOUNCEMENTS,
  updateAnnouncementSchema,
  visibleAnnouncementsSchema,
  visibleQuery,
} from './announcements.model.js';

const adminPath = '/api/admin/announcements';
const missing = { 404: notFoundResponse(announcementNotFound), 403: forbiddenResponse };

documentOperation({
  method: 'get',
  path: adminPath,
  operationId: 'adminListAnnouncements',
  tag: tags.administration.name,
  summary: 'Listar comunicados',
  description:
    'Lista paginada dos comunicados, do mais novo para o mais antigo, com a situação de cada um calculada na hora (`scheduled`, `active` ou `ended`), o público (perfis, unidades e especialidades) e quantas pessoas já o viram (`seenCount`) e dispensaram (`dismissedCount`). `status` filtra por situação. Limite: 120 requisições por minuto por IP.',
  query: announcementsQuery,
  success: { status: 200, description: 'Página de comunicados.', schema: announcementPageSchema },
  errors: { 403: forbiddenResponse },
});

documentOperation({
  method: 'post',
  path: `${adminPath}/reach`,
  operationId: 'adminEstimateAnnouncementReach',
  tag: tags.administration.name,
  summary: 'Estimar o alcance de um público',
  description:
    'Conta quantas contas ativas veriam agora um comunicado com o público enviado (perfis, unidades e especialidades), sem contar a mesma pessoa duas vezes. Usa as mesmas regras da exibição: paciente com agendamento ativo futuro ou dos últimos 12 meses na unidade ou especialidade, médico pela unidade e especialidade em que atende, administrador sempre. Não grava nada. Limite: 120 requisições por minuto por IP.',
  body: announcementReachSchema,
  success: { status: 200, description: 'Alcance estimado.', schema: announcementReachResultSchema },
  errors: { 403: forbiddenResponse },
});

documentOperation({
  method: 'post',
  path: adminPath,
  operationId: 'adminCreateAnnouncement',
  tag: tags.administration.name,
  summary: 'Criar comunicado',
  description:
    'Cria um comunicado para os perfis escolhidos e, se enviadas, só para as unidades e especialidades indicadas. Unidade ou especialidade inexistente, ou público só de administradores com unidades ou especialidades, devolvem 400. Sem `startsAt`, ele entra no ar agora; sem `endsAt`, fica até ser apagado. O texto é simples e aparece como foi escrito. Registra `announcement.created` na auditoria. Limite: 60 requisições por minuto por IP.',
  body: createAnnouncementSchema,
  success: { status: 201, description: 'Comunicado criado.', schema: announcementSchema },
  errors: { 403: forbiddenResponse },
});

documentOperation({
  method: 'patch',
  path: `${adminPath}/{id}`,
  operationId: 'adminUpdateAnnouncement',
  tag: tags.administration.name,
  summary: 'Alterar comunicado',
  description:
    'Altera só os campos enviados; `endsAt: null` remove o fim e uma lista de unidades ou especialidades substitui a anterior (vazia: todas). O fim precisa continuar depois do início. Registra `announcement.updated` na auditoria, com os nomes dos campos alterados. Limite: 60 requisições por minuto por IP.',
  params: idParams,
  body: updateAnnouncementSchema,
  success: { status: 200, description: 'Comunicado atualizado.', schema: announcementSchema },
  errors: missing,
});

documentOperation({
  method: 'delete',
  path: `${adminPath}/{id}`,
  operationId: 'adminDeleteAnnouncement',
  tag: tags.administration.name,
  summary: 'Apagar comunicado',
  description:
    'Apaga o comunicado de vez; ele some na hora para quem o via. Registra `announcement.deleted` na auditoria, guardando o título. Limite: 60 requisições por minuto por IP.',
  params: idParams,
  success: { status: 204, description: 'Comunicado apagado.' },
  errors: missing,
});

documentOperation({
  method: 'get',
  path: '/api/announcements',
  operationId: 'listAnnouncements',
  tag: tags.notifications.name,
  summary: 'Ver os comunicados no ar',
  description: `Comunicados no ar agora para o perfil da área aberta (\`role\`, um perfil da conta), no máximo ${MAX_VISIBLE_ANNOUNCEMENTS}: os críticos primeiro e, dentro de cada grupo, os de início mais recente. Uma conta só vê os comunicados dos perfis dela. Unidades e especialidades restringem o público: paciente entra com agendamento ativo futuro ou dos últimos 12 meses ali; médico, pela unidade e especialidade em que atende; administrador vê tudo o que é para administradores. Comunicados dispensados pela conta não voltam, em nenhum dispositivo. Cada comunicado devolvido conta como visto pela conta, uma vez só, para as métricas. O cliente pode consultar ao abrir a área e ao voltar o foco. Limite: 120 requisições por minuto por IP.`,
  query: visibleQuery,
  success: { status: 200, description: 'Comunicados no ar.', schema: visibleAnnouncementsSchema },
  errors: { 403: forbiddenResponse },
});

documentOperation({
  method: 'put',
  path: '/api/announcements/{id}/dismissal',
  operationId: 'dismissAnnouncement',
  tag: tags.notifications.name,
  summary: 'Dispensar um comunicado',
  description:
    'Dispensa o comunicado para a conta, em todos os dispositivos; ele deixa de aparecer em `GET /api/announcements`. Repetir não muda nada. Só vale para comunicado no ar e destinado à conta em algum dos perfis dela; os demais devolvem 404. Limite: 60 requisições por minuto por IP.',
  params: idParams,
  success: { status: 204, description: 'Comunicado dispensado.' },
  errors: { 404: notFoundResponse(announcementNotFound) },
});

interface AnnouncementsRouterDeps {
  controller: AnnouncementsController;
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
}

export function createAnnouncementsRouter({
  controller,
  requireAuth,
  requireAdmin,
}: AnnouncementsRouterDeps): Router {
  const readLimit = limitRequests(120);
  const writeLimit = limitRequests(60);
  const adminRead = [readLimit, noStore, requireAuth, requireAdmin];
  const adminWrite = [writeLimit, noStore, requireAuth, requireAdmin];
  const router = Router();
  router.get(adminPath, ...adminRead, controller.page);
  router.post(`${adminPath}/reach`, ...adminRead, controller.reach);
  router.post(adminPath, ...adminWrite, controller.create);
  router.patch(`${adminPath}/:id`, ...adminWrite, controller.update);
  router.delete(`${adminPath}/:id`, ...adminWrite, controller.remove);
  router.get('/api/announcements', readLimit, noStore, requireAuth, controller.visible);
  router.put('/api/announcements/:id/dismissal', writeLimit, noStore, requireAuth, controller.dismiss);
  return router;
}
