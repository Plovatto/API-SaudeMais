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
import { MAX_ADDENDA, MAX_NOTE_VERSIONS } from '../../database/schema/visit-records.js';
import {
  addendumInput,
  carePlanSchema,
  EDIT_WINDOW_HOURS,
  noteHistorySchema,
  updateClinicalNoteSchema,
  visitRecordSchema,
} from './visit-records.model.js';

const path = '/api/appointments/{id}/record';
const carePlanPath = '/api/patient/care-plan';

const auditNote =
  'Cada leitura de uma evolução fica na auditoria como `clinical_note.read`, cada gravação como `clinical_note.created` ou `clinical_note.updated` com o número da versão, cada adendo como `clinical_note.addendum_created` e cada leitura do histórico como `clinical_note.history_read`, só com a consulta, nunca com o texto.';

const readAccess =
  'Abre para o médico que atendeu a consulta e para outro médico que tenha com o paciente uma consulta confirmada ou concluída que começou, ou cujo atendimento já foi iniciado, há no máximo 30 dias, a mesma regra dos resultados de exame sem exigir o tipo avaliação de exames; para os demais, responde como inexistente.';

documentOperation({
  method: 'get',
  path,
  operationId: 'getVisitRecord',
  tag: tags.doctor.name,
  summary: 'Ver o registro de uma consulta',
  description: `Registro do atendimento: evolução clínica completa (queixa, achados e conduta, privados, e as orientações ao paciente), exames pedidos e retorno sugerido, cada um com a situação calculada pelo agendamento ligado. A evolução vem na versão atual, com \`edited\` verdadeiro quando foi editada, e os adendos vêm em ordem de gravação. ${readAccess} \`canEdit\` só é verdadeiro para quem atendeu, até ${EDIT_WINDOW_HOURS} horas depois da conclusão; \`canAddend\`, para quem atendeu, depois desse prazo. ${auditNote} Limite: 120 requisições por minuto por IP.`,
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
  description: `Cria a evolução de uma consulta concluída ou grava uma nova versão dela; a versão anterior nunca é sobrescrita e continua no histórico, com autor e data. Enviar os mesmos textos e códigos da versão atual não cria versão. Só o médico que a atendeu edita, até ${EDIT_WINDOW_HOURS} horas depois da conclusão; depois disso, ou se a consulta não foi concluída, a resposta é \`NOTE_LOCKED\` e nada muda (depois do prazo, use um adendo). A evolução tem no máximo ${MAX_NOTE_VERSIONS} versões (\`NOTE_VERSION_LIMIT\`). Campo ausente fica como está e texto vazio apaga o campo, mas a evolução precisa continuar com pelo menos um campo. O idioma do texto é detectado na gravação para a tradução na leitura. Em \`diagnoses\`, até 3 códigos CID-10 (hipótese ou confirmado) substituem os da versão atual; cada código com \`addToProblems\` (padrão) entra na lista de problemas do paciente, sem duplicar um problema ativo com o mesmo código. Pedidos de exame e retorno não mudam por aqui. Responde o registro atualizado; para os demais médicos, responde como inexistente. ${auditNote} Limite: 60 requisições por minuto por IP.`,
  params: idParams,
  body: updateClinicalNoteSchema,
  success: { status: 200, description: 'Evolução gravada.', schema: visitRecordSchema },
  errors: {
    403: forbiddenResponse,
    404: notFoundResponse(appointmentNotFound),
    409: conflictResponse(visitRecordConflicts.noteLocked, visitRecordConflicts.versionLimit),
    422: errorResponse(
      'A evolução ficaria sem nenhum campo (`NOTE_REQUIRED`) ou um código CID-10 não existe (`ICD_CODE_UNAVAILABLE`).',
      fieldErrorExample(visitRecordRules.noteRequired),
    ),
  },
});

documentOperation({
  method: 'get',
  path: `${path}/history`,
  operationId: 'getClinicalNoteHistory',
  tag: tags.doctor.name,
  summary: 'Ver o histórico da evolução',
  description: `Todas as versões da evolução de uma consulta, da mais nova para a mais antiga, cada uma com autor, data e os textos completos, e os adendos com autor e data. Os textos livres vêm traduzidos para o idioma pedido. ${readAccess} ${auditNote} Limite: 120 requisições por minuto por IP.`,
  params: idParams,
  success: { status: 200, description: 'Histórico da evolução.', schema: noteHistorySchema },
  errors: { 403: forbiddenResponse, 404: notFoundResponse(appointmentNotFound) },
});

documentOperation({
  method: 'post',
  path: `${path}/addenda`,
  operationId: 'addClinicalNoteAddendum',
  tag: tags.doctor.name,
  summary: 'Acrescentar um adendo à evolução',
  description: `Grava um adendo imutável (autor, data e texto) à evolução de uma consulta concluída. Só o médico que a atendeu acrescenta, e só depois de encerrado o prazo de edição de ${EDIT_WINDOW_HOURS} horas (ou antes, se a evolução já chegou a ${MAX_NOTE_VERSIONS} versões), sem prazo final; sem evolução registrada, antes disso ou se a consulta não foi concluída, a resposta é \`ADDENDUM_LOCKED\`. No máximo ${MAX_ADDENDA} adendos por consulta (\`ADDENDUM_LIMIT\`). O idioma do texto é detectado na gravação para a tradução na leitura. Responde o registro atualizado; para os demais médicos, responde como inexistente. ${auditNote} Limite: 60 requisições por minuto por IP.`,
  params: idParams,
  body: addendumInput,
  success: { status: 201, description: 'Adendo gravado.', schema: visitRecordSchema },
  errors: {
    403: forbiddenResponse,
    404: notFoundResponse(appointmentNotFound),
    409: conflictResponse(visitRecordConflicts.addendumLocked, visitRecordConflicts.addendumLimit),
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
  router.get('/api/appointments/:id/record/history', readLimit, noStore, requireAuth, requireDoctor, controller.history);
  router.post('/api/appointments/:id/record/addenda', writeLimit, noStore, requireAuth, requireDoctor, controller.addAddendum);
  router.get(carePlanPath, readLimit, noStore, requireAuth, requirePatient, controller.carePlan);
  return router;
}
