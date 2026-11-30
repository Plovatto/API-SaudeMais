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
import { idParams } from '../../lib/params.js';
import { noStore } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import { appointmentNotFound } from '../appointments/appointments.messages.js';
import type { VisitRecordsController } from './visit-records.controller.js';
import { visitRecordConflicts, visitRecordRules } from './visit-records.messages.js';
import { carePlanSchema, EDIT_WINDOW_HOURS, updateClinicalNoteSchema, visitRecordSchema } from './visit-records.model.js';

const path = '/api/appointments/{id}/record';
const carePlanPath = '/api/patient/care-plan';

const auditNote =
  'Cada leitura de uma evolução fica na auditoria como `clinical_note.read`, e cada gravação como `clinical_note.created` ou `clinical_note.updated`, só com a consulta, nunca com o texto.';

documentOperation({
  method: 'get',
  path,
  operationId: 'getVisitRecord',
  tag: tags.doctor.name,
  summary: 'Ver o registro de uma consulta',
  description: `Registro do atendimento: evolução clínica completa (queixa, achados e conduta, privados, e as orientações ao paciente), exames pedidos e retorno sugerido, cada um com a situação calculada pelo agendamento ligado. Abre para o médico que atendeu a consulta e para outro médico que tenha com o paciente uma consulta confirmada ou concluída que começou, ou cujo atendimento já foi iniciado, há no máximo 30 dias, a mesma regra dos resultados de exame sem exigir o tipo avaliação de exames; para os demais, responde como inexistente. \`canEdit\` só é verdadeiro para quem atendeu, até ${EDIT_WINDOW_HOURS} horas depois da conclusão. ${auditNote} Limite: 120 requisições por minuto por IP.`,
  params: idParams,
  success: { status: 200, description: 'Registro da consulta.', schema: visitRecordSchema },
  errors: { 403: forbiddenResponse, 404: notFoundResponse(appointmentNotFound) },
});

documentOperation({
  method: 'patch',
  path: `${path}/note`,
  operationId: 'updateClinicalNote',
  tag: tags.doctor.name,
  summary: 'Editar a evolução de uma consulta',
  description: `Cria ou muda a evolução de uma consulta concluída. Só o médico que a atendeu edita, até ${EDIT_WINDOW_HOURS} horas depois da conclusão; depois disso, ou se a consulta não foi concluída, a resposta é \`NOTE_LOCKED\` e nada muda. Campo ausente fica como está e texto vazio apaga o campo, mas a evolução precisa continuar com pelo menos um campo. O idioma do texto é detectado na gravação para a tradução na leitura. Pedidos de exame e retorno não mudam por aqui. Responde o registro atualizado; para os demais médicos, responde como inexistente. ${auditNote} Limite: 60 requisições por minuto por IP.`,
  params: idParams,
  body: updateClinicalNoteSchema,
  success: { status: 200, description: 'Evolução gravada.', schema: visitRecordSchema },
  errors: {
    403: forbiddenResponse,
    404: notFoundResponse(appointmentNotFound),
    409: conflictResponse(visitRecordConflicts.noteLocked),
    422: errorResponse(
      'A evolução ficaria sem nenhum campo (`NOTE_REQUIRED`).',
      fieldErrorExample(visitRecordRules.noteRequired),
    ),
  },
});

documentOperation({
  method: 'get',
  path: carePlanPath,
  operationId: 'getPatientCarePlan',
  tag: tags.patient.name,
  summary: 'Ver os cuidados pendentes',
  description:
    'Exames pedidos pelos médicos e retornos sugeridos que o paciente logado ainda não agendou, com o tipo de exame ou a especialidade, o médico, o prazo e a observação. Um pedido volta para a lista quando o agendamento que o atendia é cancelado, expira ou tem falta. Pedidos de exame ou especialidades desativados no catálogo não aparecem. Nunca traz a evolução clínica. Envie `id` como `examRequestId` em `POST /api/exam-bookings` ou como `followUpId` em `POST /api/appointments`. Até 50 itens de cada tipo. Limite: 120 requisições por minuto por IP.',
  success: { status: 200, description: 'Cuidados pendentes.', schema: carePlanSchema },
  errors: { 403: forbiddenResponse },
});

interface VisitRecordsRouterDeps {
  controller: VisitRecordsController;
  requireAuth: RequestHandler;
  requirePatient: RequestHandler;
  requireDoctor: RequestHandler;
}

export function createVisitRecordsRouter({
  controller,
  requireAuth,
  requirePatient,
  requireDoctor,
}: VisitRecordsRouterDeps): Router {
  const readLimit = limitRequests(120);
  const writeLimit = limitRequests(60);
  const router = Router();
  router.get('/api/appointments/:id/record', readLimit, noStore, requireAuth, requireDoctor, controller.record);
  router.patch('/api/appointments/:id/record/note', writeLimit, noStore, requireAuth, requireDoctor, controller.updateNote);
  router.get(carePlanPath, readLimit, noStore, requireAuth, requirePatient, controller.carePlan);
  return router;
}
