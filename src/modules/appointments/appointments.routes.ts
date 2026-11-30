import { Router, type RequestHandler } from 'express';
import {
  conflictResponse,
  errorResponse,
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
import {
  arrivalNotOpen,
  identityRequirementDoc,
  notStarted,
  patientArrived,
  patientConflict,
  rescheduleConflicts,
  sameSlotResponse,
} from '../bookings/bookings.messages.js';
import { ARRIVAL_WINDOW_MINUTES } from '../../database/schema/bookings.js';
import { doctorNotFound } from '../doctors/doctors.messages.js';
import type { AppointmentsController } from './appointments.controller.js';
import { visitRecordRules } from '../visit-records/visit-records.messages.js';
import { appointmentConflicts, appointmentNotFound, appointmentRules } from './appointments.messages.js';
import {
  appointmentSchema,
  bookAppointmentSchema,
  cancelAppointmentSchema,
  completeAppointmentSchema,
  confirmAppointmentSchema,
  recordAppointmentSchema,
  rescheduleSchema,
} from './appointments.model.js';

const path = '/api/appointments';
const { outsideAvailability, reasonRequired } = appointmentRules;

documentOperation({
  method: 'post',
  path,
  operationId: 'bookAppointment',
  tag: tags.scheduling.name,
  summary: 'Pedir uma consulta',
  description: `Cria o pedido de consulta do paciente logado, que nasce pendente (\`pending\`) até o médico confirmar, e avisa o médico. \`startsAt\` precisa ser o início de uma vaga devolvida por \`GET /api/doctors/{id}/availability\`; o fim vem da duração atual de consulta do médico (a escolhida por ele ou, sem escolha, a da especialidade principal), igual para todas as especialidades dele. A unidade gravada é a do perfil do médico; a especialidade gravada é a escolhida em \`specialtyId\`, que precisa ser uma das especialidades ativas do médico (\`SPECIALTY_MISMATCH\`). Os limites de agendamentos ativos futuros da política valem para todo paciente, sem exceção: no máximo \`maxActiveAppointments\` consultas e \`maxActiveBookings\` agendamentos somando consultas e exames (\`ACTIVE_LIMIT\`). Se duas pessoas pedem a mesma vaga ao mesmo tempo, só uma consegue; a outra recebe \`SLOT_TAKEN\`. Com \`followUpId\`, a consulta atende, na mesma transação, um retorno sugerido em aberto do paciente (veja \`GET /api/patient/care-plan\`): o tipo precisa ser \`follow_up\` (\`FOLLOW_UP_VISIT_TYPE\`) e a especialidade a do retorno; retorno de outra pessoa, já agendado ou de outra especialidade responde \`FOLLOW_UP_UNAVAILABLE\` e nada é gravado. Limite: 60 requisições por minuto por IP.`,
  body: bookAppointmentSchema,
  success: { status: 201, description: 'Pedido criado.', schema: appointmentSchema },
  errors: {
    403: forbiddenResponse,
    404: notFoundResponse(doctorNotFound),
    409: conflictResponse(appointmentConflicts.slotTaken, patientConflict),
    422: errorResponse(
      'Vaga inexistente (`OUTSIDE_AVAILABILITY`), unidade fechada no dia (`UNIT_CLOSED`), limite de agendamentos ativos (`ACTIVE_LIMIT`), especialidade que o médico não atende (`SPECIALTY_MISMATCH`), consulta consigo mesmo (`SELF_BOOKING`), retorno sugerido que não está em aberto (`FOLLOW_UP_UNAVAILABLE`) consulta de retorno com outro tipo (`FOLLOW_UP_VISIT_TYPE`) ou retorno com um médico com quem o paciente nunca teve consulta concluída, sem um retorno sugerido (`FOLLOW_UP_WITHOUT_VISIT`). ' + identityRequirementDoc,
      {
        message: outsideAvailability.message,
        code: outsideAvailability.code,
        fields: { [outsideAvailability.field]: outsideAvailability.message },
      },
    ),
  },
});

documentOperation({
  method: 'get',
  path: `${path}/{id}`,
  operationId: 'getAppointment',
  tag: tags.scheduling.name,
  summary: 'Ver uma consulta',
  description:
    'Detalhe da consulta com paciente, médico, especialidade, unidade, observações e histórico. Abre só para o paciente dela e para o médico que a atende; para os demais, responde como inexistente. Limite: 120 requisições por minuto por IP.',
  params: idParams,
  success: { status: 200, description: 'Consulta.', schema: appointmentSchema },
  errors: {
    403: { ...forbiddenResponse, description: 'A conta não tem perfil de paciente nem de médico (`FORBIDDEN`).' },
    404: notFoundResponse(appointmentNotFound),
  },
});

documentOperation({
  method: 'post',
  path: `${path}/{id}/cancel`,
  operationId: 'cancelAppointment',
  tag: tags.scheduling.name,
  summary: 'Cancelar uma consulta',
  description:
    'Cancela uma consulta pendente ou confirmada que ainda não começou e avisa a outra parte depois do commit: o médico recebe `appointment_cancelled_by_patient` e o paciente recebe `appointment_cancelled`. Cancelam o paciente dela, com motivo opcional, e o médico que a atende, com motivo obrigatório. Envie em `startsAt` o início que a tela mostrava: se a consulta mudou, já começou ou já foi encerrada, a resposta é `INVALID_STATE` e nada muda. O paciente pode cancelar uma consulta confirmada dentro da janela da política (`appointmentLateWindowHours`), e o cancelamento fica marcado como tardio. A vaga volta a ficar livre. Responde o detalhe atualizado; para os demais usuários, responde como inexistente. Limite: 60 requisições por minuto por IP.',
  params: idParams,
  body: cancelAppointmentSchema,
  success: { status: 200, description: 'Consulta cancelada.', schema: appointmentSchema },
  errors: {
    403: { ...forbiddenResponse, description: 'A conta não tem perfil de paciente nem de médico (`FORBIDDEN`).' },
    404: notFoundResponse(appointmentNotFound),
    409: conflictResponse(appointmentConflicts.invalidState),
    422: errorResponse('O médico não informou o motivo (`REASON_REQUIRED`).', {
      message: reasonRequired.message,
      code: reasonRequired.code,
      fields: { [reasonRequired.field]: reasonRequired.message },
    }),
  },
});

documentOperation({
  method: 'post',
  path: `${path}/{id}/confirm`,
  operationId: 'confirmAppointment',
  tag: tags.doctor.name,
  summary: 'Confirmar uma consulta',
  description:
    'Confirma um pedido pendente (`pending`) que ainda não começou, registra o evento `confirmed` com o médico como autor e, depois do commit, avisa o paciente com `appointment_confirmed`. Só o médico que atende a consulta confirma. Envie em `startsAt` o início que a tela mostrava: se o paciente reagendou ou cancelou, se a consulta já foi confirmada ou se o horário já chegou, a resposta é `INVALID_STATE` e nada muda. Horário desatualizado, consulta já iniciada e pedido expirado respondem todos com esse mesmo código; não existem `NOT_STARTED` nem `EXPIRED` nesta rota. Responde o detalhe atualizado; para os demais médicos, responde como inexistente. Limite: 60 requisições por minuto por IP.',
  params: idParams,
  body: confirmAppointmentSchema,
  success: { status: 200, description: 'Consulta confirmada.', schema: appointmentSchema },
  errors: {
    403: forbiddenResponse,
    404: notFoundResponse(appointmentNotFound),
    409: {
      ...conflictResponse(appointmentConflicts.notConfirmable),
      description:
        'O `startsAt` enviado está desatualizado, a consulta já foi confirmada ou cancelada, já começou ou o pedido expirou (`INVALID_STATE`).',
    },
  },
});

const outcomes = [
  {
    action: 'complete',
    operationId: 'completeAppointment',
    summary: 'Concluir uma consulta',
    status: 'completed',
    done: 'Consulta concluída.',
    body: completeAppointmentSchema,
    extra:
      ' Em `metrics`, o médico pode registrar a pressão (sistólica e diastólica juntas), o peso ou os dois, gravados na mesma transação da conclusão; se a conclusão é recusada, nada é gravado. As medidas aparecem no detalhe da consulta e nos cartões do início do paciente, e nunca vão para logs, auditoria ou notificações. Em `record`, o médico pode gravar, na mesma transação, o registro do atendimento: a evolução clínica (queixa, achados, avaliação com até 3 códigos CID-10 e conduta, privados aos médicos, e orientações, que o paciente vê no detalhe da consulta; cada código entra por padrão na lista de problemas do paciente, sem duplicar um problema ativo com o mesmo código, `ICD_CODE_UNAVAILABLE` se o código não existe), até 10 exames pedidos, um por tipo de exame ativo (`EXAM_TYPE_UNAVAILABLE`), e um retorno sugerido em 7 a 365 dias na mesma especialidade. O paciente recebe `exam_requested` e `follow_up_suggested` depois do commit. A evolução pode ser editada por 24 horas em `PATCH /api/appointments/{id}/record/note`.',
    unprocessable: {
      422: errorResponse(
        'Um dos exames pedidos não está ativo no catálogo (`EXAM_TYPE_UNAVAILABLE`) ou um código CID-10 não existe (`ICD_CODE_UNAVAILABLE`); nada é gravado.',
        fieldErrorExample(visitRecordRules.examTypeUnavailable),
      ),
    },
  },
  {
    action: 'no-show',
    operationId: 'recordAppointmentNoShow',
    summary: 'Registrar falta em uma consulta',
    status: 'no_show',
    done: 'Falta registrada.',
    body: recordAppointmentSchema,
    extra:
      ' Se o médico registrou a chegada do paciente, a falta é recusada com `PATIENT_ARRIVED` até ele desfazer a chegada em `POST /api/appointments/{id}/arrival/undo`.',
    unprocessable: {},
  },
] as const;

for (const { action, operationId, summary, status, done, body, extra, unprocessable } of outcomes) {
  documentOperation({
    method: 'post',
    path: `${path}/{id}/${action}`,
    operationId,
    tag: tags.doctor.name,
    summary,
    description: `Muda uma consulta confirmada (\`confirmed\`) que já começou para \`${status}\` e registra o evento \`${status}\` com o médico como autor; ninguém é avisado sobre a mudança de situação. Só o médico que atende a consulta registra, e só a partir do horário de início; a única exceção é concluir um atendimento já iniciado em \`POST /api/appointments/{id}/start\`, que vale mesmo antes do horário. Nenhuma consulta é concluída automaticamente: a confirmada cujo horário passou fica aguardando registro até o médico concluir ou registrar a falta. Envie em \`startsAt\` o início que a tela mostrava: se a consulta está confirmada com esse horário, mas ainda não começou, a resposta é \`NOT_STARTED\`; se o horário mudou, se ela não está confirmada ou se já foi concluída ou marcada como falta, a resposta é \`INVALID_STATE\`. Nos dois casos nada muda. Conclusão e falta disputam a mesma consulta, e só a primeira vale.${extra} Responde o detalhe atualizado; para os demais médicos, responde como inexistente. Limite: 60 requisições por minuto por IP.`,
    params: idParams,
    body,
    success: { status: 200, description: done, schema: appointmentSchema },
    errors: {
      403: forbiddenResponse,
      404: notFoundResponse(appointmentNotFound),
      409: {
        ...conflictResponse(appointmentConflicts.notRecordable, notStarted, patientArrived),
        description:
          'O `startsAt` enviado está desatualizado, a consulta não está confirmada ou já foi registrada (`INVALID_STATE`), ela ainda não começou nem teve o atendimento iniciado (`NOT_STARTED`), ou, na falta, o paciente tem chegada registrada (`PATIENT_ARRIVED`).',
      },
      ...unprocessable,
    },
  });
}
interface VisitStepDoc {
  action: string;
  operationId: string;
  summary: string;
  event: string;
  audit: string;
  done: string;
  rule: string;
  conflicts: [FieldConflict, ...FieldConflict[]];
  conflictText: string;
}

const visitSteps: VisitStepDoc[] = [
  {
    action: 'arrival',
    operationId: 'recordAppointmentArrival',
    summary: 'Registrar a chegada do paciente',
    event: 'arrived',
    audit: 'appointment.arrived',
    done: 'Chegada registrada.',
    rule: `Grava em \`arrivedAt\` a chegada do paciente a uma consulta confirmada (\`confirmed\`) ainda sem chegada. Vale no dia da consulta, no fuso de São Paulo, a partir de ${ARRIVAL_WINDOW_MINUTES} minutos antes do início: a recepção costuma pedir que o paciente chegue de 15 a 30 minutos antes, e a margem cobre quem chega mais cedo sem permitir marcar a chegada horas antes, o que travaria o cancelamento do paciente. Fora dessa janela, a resposta é \`ARRIVAL_NOT_OPEN\`. Depois da chegada, o paciente não cancela nem reagenda, a falta é recusada e o tempo de espera aparece na agenda.`,
    conflicts: [appointmentConflicts.visitChanged, arrivalNotOpen],
    conflictText:
      'O `startsAt` enviado está desatualizado, a consulta não está confirmada ou já tem chegada (`INVALID_STATE`), ou ainda não é o dia da consulta ou falta mais do que a janela para o início (`ARRIVAL_NOT_OPEN`).',
  },
  {
    action: 'arrival/undo',
    operationId: 'undoAppointmentArrival',
    summary: 'Desfazer a chegada do paciente',
    event: 'arrival_undone',
    audit: 'appointment.arrival_undone',
    done: 'Chegada desfeita.',
    rule: 'Apaga a chegada registrada por engano, enquanto o atendimento não foi iniciado; `arrivedAt` volta a nulo e as ações voltam a ser as de antes da chegada.',
    conflicts: [appointmentConflicts.visitChanged],
    conflictText:
      'O `startsAt` enviado está desatualizado, a consulta não está confirmada, não tem chegada ou o atendimento já foi iniciado (`INVALID_STATE`).',
  },
  {
    action: 'start',
    operationId: 'startAppointmentVisit',
    summary: 'Iniciar o atendimento',
    event: 'started',
    audit: 'appointment.started',
    done: 'Atendimento iniciado.',
    rule: 'Grava em `startedAt` o início do atendimento de uma consulta confirmada com chegada registrada e ainda não iniciada. Um atendimento iniciado pode ser concluído mesmo antes do horário de início e não aceita mais desfazer a chegada nem registrar falta.',
    conflicts: [appointmentConflicts.visitChanged],
    conflictText:
      'O `startsAt` enviado está desatualizado, a consulta não está confirmada, ainda não tem chegada ou o atendimento já foi iniciado (`INVALID_STATE`).',
  },
];

for (const { action, operationId, summary, event, audit, done, rule, conflicts, conflictText } of visitSteps) {
  documentOperation({
    method: 'post',
    path: `${path}/{id}/${action}`,
    operationId,
    tag: tags.doctor.name,
    summary,
    description: `${rule} Registra o evento \`${event}\` com o médico como autor e a auditoria \`${audit}\`, só com a consulta; ninguém é avisado. Só o médico que atende a consulta registra. Envie em \`startsAt\` o início que a tela mostrava. Ações simultâneas na mesma consulta disputam a mesma linha, e só a primeira vale; nas outras nada muda. Responde o detalhe atualizado; para os demais médicos, responde como inexistente. Limite: 60 requisições por minuto por IP.`,
    params: idParams,
    body: recordAppointmentSchema,
    success: { status: 200, description: done, schema: appointmentSchema },
    errors: {
      403: forbiddenResponse,
      404: notFoundResponse(appointmentNotFound),
      409: { ...conflictResponse(...conflicts), description: conflictText },
    },
  });
}

documentOperation({
  method: 'post',
  path: `${path}/{id}/reschedule`,
  operationId: 'rescheduleAppointment',
  tag: tags.scheduling.name,
  summary: 'Reagendar uma consulta',
  description:
    'Troca o horário de uma consulta pendente ou confirmada que ainda não começou, na mesma linha e em uma única transação: a consulta volta a pendente (`pending`) até o médico confirmar de novo, `reschedule_count` aumenta, o evento `rescheduled` guarda o horário anterior e o novo, e o médico recebe `appointment_rescheduled` depois do commit. A vaga antiga só fica livre se a nova for garantida. Só o paciente dela reagenda. Envie em `startsAt` o início que a tela mostrava (se mudou, a resposta é `INVALID_STATE`) e em `newStartsAt` o início de uma vaga devolvida por `GET /api/doctors/{id}/availability?rescheduling={id}`, em que a própria consulta não ocupa a agenda. Consulta confirmada dentro da janela da política (`appointmentLateWindowHours`) não pode ser reagendada (`RESCHEDULE_WINDOW_CLOSED`), só cancelada, e cada consulta aceita até `maxReschedules` reagendamentos (`RESCHEDULE_LIMIT`). Erros sobre a nova vaga vêm em `fields.newStartsAt`. Responde o detalhe atualizado; para os demais usuários, responde como inexistente. Limite: 60 requisições por minuto por IP.',
  params: idParams,
  body: rescheduleSchema,
  success: { status: 200, description: 'Consulta reagendada.', schema: appointmentSchema },
  errors: {
    403: forbiddenResponse,
    404: notFoundResponse(appointmentNotFound),
    409: conflictResponse(
      rescheduleConflicts.windowClosed,
      rescheduleConflicts.limit,
      appointmentConflicts.slotTaken,
      patientConflict,
      appointmentConflicts.notReschedulable,
    ),
    422: sameSlotResponse,
  },
});

interface AppointmentsRouterDeps {
  controller: AppointmentsController;
  requireAuth: RequestHandler;
  requirePatient: RequestHandler;
  requireDoctor: RequestHandler;
}

export function createAppointmentsRouter({
  controller,
  requireAuth,
  requirePatient,
  requireDoctor,
}: AppointmentsRouterDeps): Router {
  const readLimit = limitRequests(120);
  const writeLimit = limitRequests(60);
  const router = Router();
  router.post(path, writeLimit, noStore, requireAuth, requirePatient, controller.book);
  router.get(`${path}/:id`, readLimit, noStore, requireAuth, controller.detail);
  router.post(`${path}/:id/confirm`, writeLimit, noStore, requireAuth, requireDoctor, controller.confirm);
  router.post(`${path}/:id/cancel`, writeLimit, noStore, requireAuth, controller.cancel);
  router.post(`${path}/:id/complete`, writeLimit, noStore, requireAuth, requireDoctor, controller.complete);
  router.post(`${path}/:id/no-show`, writeLimit, noStore, requireAuth, requireDoctor, controller.noShow);
  router.post(`${path}/:id/arrival`, writeLimit, noStore, requireAuth, requireDoctor, controller.arrive);
  router.post(`${path}/:id/arrival/undo`, writeLimit, noStore, requireAuth, requireDoctor, controller.undoArrival);
  router.post(`${path}/:id/start`, writeLimit, noStore, requireAuth, requireDoctor, controller.start);
  router.post(`${path}/:id/reschedule`, writeLimit, noStore, requireAuth, requirePatient, controller.reschedule);
  return router;
}
