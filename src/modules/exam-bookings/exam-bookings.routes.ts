import { Router, type RequestHandler } from 'express';
import { conflictResponse, errorResponse, forbiddenResponse, notFoundResponse } from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { idParams } from '../../lib/params.js';
import { noStore } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import { rescheduleSchema } from '../appointments/appointments.model.js';
import { identityRequirementDoc, patientConflict, rescheduleConflicts, sameSlotResponse } from '../bookings/bookings.messages.js';
import { MAX_AVAILABILITY_DAYS } from '../doctors/doctors.model.js';
import type { ExamBookingsController } from './exam-bookings.controller.js';
import {
  examBookingNotFound,
  examConflicts,
  examOfferNotFound,
  outsideExamAvailability,
} from './exam-bookings.messages.js';
import {
  bookExamSchema,
  cancelExamSchema,
  examAvailabilityQuery,
  examAvailabilitySchema,
  examBookingSchema,
} from './exam-bookings.model.js';

const path = '/api/exam-bookings';

documentOperation({
  method: 'get',
  path: '/api/exam-availability',
  operationId: 'getExamAvailability',
  tag: tags.scheduling.name,
  summary: 'Ver as vagas de um exame na unidade',
  description: `Vagas do exame na unidade entre \`from\` e \`to\` (datas de São Paulo, até ${MAX_AVAILABILITY_DAYS} dias por vez), agrupadas por dia. Cada vaga dura o tempo do tipo de exame e começa na abertura da unidade, em passos dessa duração, cabendo inteira no horário do dia. \`remaining\` é quantos lugares ainda cabem na vaga: a capacidade da oferta menos os exames confirmados que a ocupam, contados por sobreposição de horário. Vagas sem lugar, antes da antecedência mínima ou depois do horizonte da política de agendamento não aparecem, e dias sem vaga ficam de fora. Unidade, tipo de exame ou oferta inativos ou inexistentes respondem \`NOT_FOUND\`. Para agendar, envie o \`startsAt\` recebido, sem montar o horário no cliente. Na tela de reagendar, envie \`rescheduling\` com o id do exame: ele deixa de ocupar lugar na lista, e o horário atual dele conta o lugar como livre. Limite: 120 requisições por minuto por IP.`,
  query: examAvailabilityQuery,
  success: { status: 200, description: 'Dias com vagas livres.', schema: examAvailabilitySchema },
  errors: { 403: forbiddenResponse, 404: notFoundResponse(examOfferNotFound) },
});

documentOperation({
  method: 'post',
  path,
  operationId: 'bookExam',
  tag: tags.scheduling.name,
  summary: 'Agendar um exame',
  description: `Agenda o exame do paciente logado, que já nasce confirmado (\`confirmed\`) e recebe um código público (\`EX-\` e seis letras ou números) para apresentar na unidade. \`startsAt\` precisa ser o início de uma vaga devolvida por \`GET /api/exam-availability\`; o fim vem da duração atual do tipo de exame. O exame ocupa o menor lugar livre da vaga, até a capacidade da oferta. Os limites de agendamentos ativos futuros da política valem para todo paciente, sem exceção: no máximo \`maxActiveExams\` exames e \`maxActiveBookings\` agendamentos somando consultas e exames (\`ACTIVE_LIMIT\`). Se o último lugar é disputado ao mesmo tempo, só um paciente consegue; os outros recebem \`NO_CAPACITY\`. Com \`examRequestId\`, o exame atende, na mesma transação, um pedido de exame em aberto do paciente (veja \`GET /api/patient/care-plan\`), que precisa ser do mesmo tipo de exame; pedido de outra pessoa, já agendado ou de outro tipo responde \`EXAM_REQUEST_UNAVAILABLE\` e nada é gravado. Dois agendamentos simultâneos para o mesmo pedido: só um consegue. Limite: 60 requisições por minuto por IP.`,
  body: bookExamSchema,
  success: { status: 201, description: 'Exame agendado.', schema: examBookingSchema },
  errors: {
    403: forbiddenResponse,
    404: notFoundResponse(examOfferNotFound),
    409: conflictResponse(examConflicts.noCapacity, patientConflict),
    422: errorResponse('Vaga inexistente (`OUTSIDE_AVAILABILITY`), unidade fechada no dia (`UNIT_CLOSED`), limite de agendamentos ativos (`ACTIVE_LIMIT`) ou pedido de exame que não está em aberto (`EXAM_REQUEST_UNAVAILABLE`). ' + identityRequirementDoc, {
      message: outsideExamAvailability.message,
      code: outsideExamAvailability.code,
      fields: { [outsideExamAvailability.field]: outsideExamAvailability.message },
    }),
  },
});

documentOperation({
  method: 'get',
  path: `${path}/{id}`,
  operationId: 'getExamBooking',
  tag: tags.scheduling.name,
  summary: 'Ver um exame',
  description:
    'Detalhe do exame com unidade, tipo de exame e orientações de preparo, código público, observações, cancelamento e histórico. Abre só para o paciente dele; para os demais, responde como inexistente. Limite: 120 requisições por minuto por IP.',
  params: idParams,
  success: { status: 200, description: 'Exame.', schema: examBookingSchema },
  errors: { 403: forbiddenResponse, 404: notFoundResponse(examBookingNotFound) },
});

documentOperation({
  method: 'post',
  path: `${path}/{id}/cancel`,
  operationId: 'cancelExamBooking',
  tag: tags.scheduling.name,
  summary: 'Cancelar um exame',
  description:
    'Cancela um exame confirmado que ainda não começou e libera o lugar na vaga. Só o paciente dele cancela. Envie em `startsAt` o início que a tela mostrava: se o exame mudou, já começou ou já foi encerrado, a resposta é `INVALID_STATE` e nada muda. Dentro da janela da política (`examLateWindowHours`), o cancelamento fica marcado como tardio. Responde o detalhe atualizado; para os demais usuários, responde como inexistente. Limite: 60 requisições por minuto por IP.',
  params: idParams,
  body: cancelExamSchema,
  success: { status: 200, description: 'Exame cancelado.', schema: examBookingSchema },
  errors: {
    403: forbiddenResponse,
    404: notFoundResponse(examBookingNotFound),
    409: conflictResponse(examConflicts.invalidState),
  },
});

documentOperation({
  method: 'post',
  path: `${path}/{id}/reschedule`,
  operationId: 'rescheduleExamBooking',
  tag: tags.scheduling.name,
  summary: 'Reagendar um exame',
  description:
    'Troca o horário de um exame confirmado que ainda não começou, na mesma linha e em uma única transação: o exame continua confirmado e com o mesmo código, `reschedule_count` aumenta e o evento `rescheduled` guarda o horário anterior e o novo. O exame mantém o lugar (raia) atual se ele estiver livre no novo horário; senão, ocupa o menor lugar livre, até a capacidade da oferta. O lugar antigo só fica livre se o novo for garantido. Só o paciente dele reagenda. Envie em `startsAt` o início que a tela mostrava (se mudou, a resposta é `INVALID_STATE`) e em `newStartsAt` o início de uma vaga devolvida por `GET /api/exam-availability?rescheduling={id}`, em que o próprio exame não ocupa lugar. Dentro da janela da política (`examLateWindowHours`) o exame não pode ser reagendado (`RESCHEDULE_WINDOW_CLOSED`), só cancelado, e cada exame aceita até `maxReschedules` reagendamentos (`RESCHEDULE_LIMIT`). Erros sobre a nova vaga vêm em `fields.newStartsAt`. Responde o detalhe atualizado; para os demais usuários, responde como inexistente. Limite: 60 requisições por minuto por IP.',
  params: idParams,
  body: rescheduleSchema,
  success: { status: 200, description: 'Exame reagendado.', schema: examBookingSchema },
  errors: {
    403: forbiddenResponse,
    404: notFoundResponse(examBookingNotFound),
    409: conflictResponse(
      examConflicts.noCapacity,
      patientConflict,
      rescheduleConflicts.windowClosed,
      rescheduleConflicts.limit,
      examConflicts.notReschedulable,
    ),
    422: sameSlotResponse,
  },
});

interface ExamBookingsRouterDeps {
  controller: ExamBookingsController;
  requireAuth: RequestHandler;
  requirePatient: RequestHandler;
}

export function createExamBookingsRouter({ controller, requireAuth, requirePatient }: ExamBookingsRouterDeps): Router {
  const readLimit = limitRequests(120);
  const writeLimit = limitRequests(60);
  const patientOnly = [noStore, requireAuth, requirePatient];
  const router = Router();
  router.get('/api/exam-availability', readLimit, ...patientOnly, controller.availability);
  router.post(path, writeLimit, ...patientOnly, controller.book);
  router.get(`${path}/:id`, readLimit, ...patientOnly, controller.detail);
  router.post(`${path}/:id/cancel`, writeLimit, ...patientOnly, controller.cancel);
  router.post(`${path}/:id/reschedule`, writeLimit, ...patientOnly, controller.reschedule);
  return router;
}
