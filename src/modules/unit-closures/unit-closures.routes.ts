import { Router, type RequestHandler } from 'express';
import {
  errorResponse,
  exampleRestrictedResponse,
  fieldErrorExample,
  forbiddenResponse,
  notFoundResponse,
} from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import type { FieldConflict } from '../../lib/app-error.js';
import { idParams } from '../../lib/params.js';
import { noStore } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import { MAX_CLOSURE_DAYS, MAX_CLOSURE_REASON } from '../../database/schema/unit-closures.js';
import { scheduleMessages } from '../doctor-schedule/doctor-schedule.messages.js';
import type { UnitClosuresController } from './unit-closures.controller.js';
import { closureMessages, closureNotFound, MAX_CLOSURE_LEAD_DAYS } from './unit-closures.messages.js';
import {
  closurePageSchema,
  closuresQuery,
  createClosureSchema,
  createdClosuresSchema,
  doctorClosuresSchema,
  holidaysQuery,
  holidaysSchema,
  impactRequestSchema,
  impactSchema,
  importHolidaysSchema,
  MAX_DOCTOR_CLOSURES,
} from './unit-closures.model.js';

const adminPath = '/api/admin/unit-closures';
const holidaysPath = `${adminPath}/holidays`;
const doctorPath = '/api/doctor/closures';

const fieldError = (description: string, conflict: FieldConflict) => errorResponse(description, fieldErrorExample(conflict));

const draftRejected = fieldError(
  `Início no passado (\`PAST_DATE\`), a mais de ${MAX_CLOSURE_LEAD_DAYS} dias (\`DATE_TOO_FAR\`) ou unidade inexistente (\`UNIT_NOT_FOUND\`).`,
  closureMessages.pastStart,
);

const draftRules = `O período vai de \`startsOn\` a \`endsOn\` (inclusive, no fuso de São Paulo), começa hoje ou depois, em até ${MAX_CLOSURE_LEAD_DAYS} dias, e dura no máximo ${MAX_CLOSURE_DAYS} dias. \`unitIds: null\` vale para todas as unidades.`;

documentOperation({
  method: 'get',
  path: adminPath,
  operationId: 'adminListUnitClosures',
  tag: tags.administration.name,
  summary: 'Listar fechamentos de unidades',
  description:
    'Lista paginada dos fechamentos de unidades (feriados, manutenções e outros). `when=upcoming` traz os em andamento e futuros; `when=past`, os já terminados. Limite: 120 requisições por minuto por IP.',
  query: closuresQuery,
  success: { status: 200, description: 'Página de fechamentos.', schema: closurePageSchema },
  errors: { 403: forbiddenResponse },
});

documentOperation({
  method: 'post',
  path: `${adminPath}/impact`,
  operationId: 'adminPreviewUnitClosureImpact',
  tag: tags.administration.name,
  summary: 'Prever o impacto de um fechamento',
  description: `Conta e lista, paginados, os agendamentos pendentes e confirmados que seriam cancelados por um fechamento ainda não criado, do mais próximo ao mais distante. Não altera nada. ${draftRules} Limite: 60 requisições por minuto por IP.`,
  body: impactRequestSchema,
  success: { status: 200, description: 'Agendamentos afetados.', schema: impactSchema },
  errors: { 403: forbiddenResponse, 422: draftRejected },
});

documentOperation({
  method: 'post',
  path: adminPath,
  operationId: 'adminCreateUnitClosure',
  tag: tags.administration.name,
  summary: 'Fechar unidades',
  description: `Cria um fechamento por unidade escolhida (ou um só para todas). Dias fechados deixam de ter vagas de consulta e de exame, e marcar ou reagendar para eles responde \`UNIT_CLOSED\`. Com \`cancelAffected\` (padrão), cancela na mesma transação os agendamentos pendentes e confirmados das unidades no período, como cancelados pela administração e com o motivo do fechamento, avisando pacientes e médicos por notificação e e-mail. Repetir o mesmo pedido não duplica: devolve os fechamentos existentes e só cancela o que ainda estiver ativo. ${draftRules} Motivo de até ${MAX_CLOSURE_REASON} caracteres, traduzido na leitura. Registra \`unit_closure.created\` e, quando cancela, \`unit_closure.bookings_cancelled\` na auditoria. Limite: 30 requisições por minuto por IP.`,
  body: createClosureSchema,
  success: { status: 201, description: 'Fechamentos do pedido.', schema: createdClosuresSchema },
  errors: { 403: exampleRestrictedResponse, 422: draftRejected },
});

documentOperation({
  method: 'delete',
  path: `${adminPath}/{id}`,
  operationId: 'adminDeleteUnitClosure',
  tag: tags.administration.name,
  summary: 'Apagar um fechamento',
  description:
    'Apaga um fechamento que ainda não começou; os dias voltam a ter vagas. Agendamentos já cancelados continuam cancelados. Registra `unit_closure.deleted` na auditoria. Limite: 30 requisições por minuto por IP.',
  params: idParams,
  success: { status: 204, description: 'Fechamento apagado.' },
  errors: {
    403: exampleRestrictedResponse,
    404: notFoundResponse(closureNotFound),
    422: fieldError('O fechamento já começou (`CLOSURE_STARTED`).', closureMessages.started),
  },
});

documentOperation({
  method: 'get',
  path: holidaysPath,
  operationId: 'adminListNationalHolidays',
  tag: tags.administration.name,
  summary: 'Listar feriados nacionais do ano',
  description:
    'Feriados nacionais do Brasil no ano pedido (o atual ou o próximo), calculados no servidor: os de data fixa e os móveis pela Páscoa. Carnaval e Corpus Christi vêm como ponto facultativo (`optional`). Cada um diz se já há fechamento de todas as unidades no dia (`registered`), se já passou (`past`) e quantos agendamentos ativos há nele. Limite: 120 requisições por minuto por IP.',
  query: holidaysQuery,
  success: { status: 200, description: 'Feriados do ano.', schema: holidaysSchema },
  errors: { 403: forbiddenResponse, 422: fieldError('Ano fora do intervalo (`YEAR_OUT_OF_RANGE`).', closureMessages.yearOutOfRange) },
});

documentOperation({
  method: 'post',
  path: holidaysPath,
  operationId: 'adminImportNationalHolidays',
  tag: tags.administration.name,
  summary: 'Importar feriados nacionais',
  description:
    'Fecha todas as unidades nos feriados nacionais escolhidos, com o nome do feriado como motivo, no idioma da requisição. Segue as regras de `adminCreateUnitClosure`, inclusive `cancelAffected` e a repetição sem duplicar. Registra `unit_closure.created` para cada novo fechamento. Limite: 30 requisições por minuto por IP.',
  body: importHolidaysSchema,
  success: { status: 201, description: 'Fechamentos criados ou já existentes.', schema: createdClosuresSchema },
  errors: {
    403: exampleRestrictedResponse,
    422: fieldError(
      'Data que não é feriado nacional futuro (`NOT_A_HOLIDAY`) ou de um ano que não é o atual nem o próximo (`YEAR_OUT_OF_RANGE`).',
      closureMessages.notAHoliday,
    ),
  },
});

documentOperation({
  method: 'get',
  path: doctorPath,
  operationId: 'listDoctorUnitClosures',
  tag: tags.doctor.name,
  summary: 'Ver os fechamentos da unidade',
  description: `Até ${MAX_DOCTOR_CLOSURES} fechamentos em andamento ou futuros da unidade do médico logado, inclusive os de todas as unidades, em ordem de data. Dias fechados não geram vagas. Limite: 120 requisições por minuto por IP.`,
  success: { status: 200, description: 'Fechamentos da unidade.', schema: doctorClosuresSchema },
  errors: { 403: forbiddenResponse, 404: notFoundResponse(scheduleMessages.profileMissing) },
});

interface UnitClosuresRouterDeps {
  controller: UnitClosuresController;
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
  requireDoctor: RequestHandler;
}

export function createUnitClosuresRouter({
  controller,
  requireAuth,
  requireAdmin,
  requireDoctor,
}: UnitClosuresRouterDeps): Router {
  const admin = (limit: number) => [limitRequests(limit), noStore, requireAuth, requireAdmin];
  const router = Router();
  router.get(adminPath, ...admin(120), controller.page);
  router.post(`${adminPath}/impact`, ...admin(60), controller.impact);
  router.get(holidaysPath, ...admin(120), controller.holidays);
  router.post(holidaysPath, ...admin(30), controller.importHolidays);
  router.post(adminPath, ...admin(30), controller.create);
  router.delete(`${adminPath}/:id`, ...admin(30), controller.remove);
  router.get(doctorPath, limitRequests(120), noStore, requireAuth, requireDoctor, controller.ofDoctor);
  return router;
}
