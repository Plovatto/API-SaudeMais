import { Router, type RequestHandler } from 'express';
import { errorResponse } from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { noStore } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import { patientParams } from '../exam-results/exam-results.model.js';
import type { PatientChartController } from './patient-chart.controller.js';
import { noCareLink } from './patient-chart.messages.js';
import {
  CARE_LINK_DAYS,
  CHART_PAGE,
  chartExamPageSchema,
  encounterPageSchema,
  encountersQuery,
  examsQuery,
  patientSummarySchema,
} from './patient-chart.model.js';

const path = '/api/doctor/patients/{patientId}';
const careLink = `Exige que o médico logado tenha com o paciente um pedido de consulta a confirmar que ainda não começou ou uma consulta confirmada ou concluída que começou há no máximo ${CARE_LINK_DAYS} dias (ou que ainda vai começar); sem esse vínculo, inclusive com um paciente inexistente, a resposta é 403 \`${noCareLink.code}\`, sem revelar se o paciente existe. Cada leitura fica na auditoria como \`patient_chart.read\`, só com o paciente e a parte lida, nunca com dados de saúde. Limite: 120 requisições por minuto por IP.`;
const errors = {
  403: errorResponse(
    `Sem o perfil de médico (\`FORBIDDEN\`) ou sem vínculo de atendimento com o paciente (\`${noCareLink.code}\`).`,
    noCareLink,
  ),
};

documentOperation({
  method: 'get',
  path: `${path}/summary`,
  operationId: 'getDoctorPatientSummary',
  tag: tags.doctor.name,
  summary: 'Ver o resumo de um paciente',
  description: `Cabeçalho do prontuário do paciente \`patientId\`: nome, idade, telefone e e-mail, os totais de consultas concluídas, faltas e próximas consultas na clínica, a pressão e o peso mais recentes e as séries de medidas para os gráficos de tendência. ${careLink}`,
  params: patientParams,
  success: { status: 200, description: 'Resumo do paciente.', schema: patientSummarySchema },
  errors,
});

const pagination = `A paginação é por cursor, estável mesmo com novos registros: envie em \`cursor\` o \`nextCursor\` da resposta anterior até ele vir nulo; cursor alterado responde 400. Até ${CHART_PAGE} itens por resposta.`;
const recordRule =
  'Evoluções, pedidos de exame e retornos de outros médicos só aparecem para quem atendeu o paciente nos últimos 30 dias (a mesma regra de `GET /api/appointments/{id}/record`); os do próprio médico aparecem sempre. Os textos livres vêm traduzidos para o idioma pedido.';

documentOperation({
  method: 'get',
  path: `${path}/encounters`,
  operationId: 'listDoctorPatientEncounters',
  tag: tags.doctor.name,
  summary: 'Ver os atendimentos de um paciente',
  description: `Histórico do paciente \`patientId\` agrupado por atendimento, do mais recente para o mais antigo: um item por consulta com qualquer médico da clínica (data, tipo, especialidade, médico e situação) com o que foi registrado nela (evolução SOAP, exames pedidos com a situação de cada um, retorno sugerido, medidas e, nas consultas do médico logado, os documentos emitidos, sem o conteúdo) e um item por exame agendado, com a chegada do resultado (sem os valores). ${recordRule} Consulta de outro médico sem esse vínculo vem com \`restricted\` e sem os registros. Cada evolução mostrada fica na auditoria como \`clinical_note.read\`. Os dados de cancelamento só aparecem nas consultas do médico logado. Filtro \`filter\`: todos, só as consultas com o médico logado ou só as das especialidades dele. ${pagination} ${careLink}`,
  params: patientParams,
  query: encountersQuery,
  success: { status: 200, description: 'Página de atendimentos.', schema: encounterPageSchema },
  errors,
});

documentOperation({
  method: 'get',
  path: `${path}/exams`,
  operationId: 'listDoctorPatientExams',
  tag: tags.doctor.name,
  summary: 'Ver os exames de um paciente',
  description: `Exames do paciente \`patientId\`, do mais recente para o mais antigo: cada pedido de exame com a etapa (em aberto, agendado ou com resultado), o médico e a consulta que pediram, o exame agendado que o atende e a chegada do resultado, e os exames agendados sem pedido. Exames cancelados sem pedido ficam de fora. Os valores do resultado seguem a regra de \`GET /api/doctor/patients/{patientId}/exam-results\`. ${recordRule} Filtro \`status\` pela etapa. ${pagination} ${careLink}`,
  params: patientParams,
  query: examsQuery,
  success: { status: 200, description: 'Página de exames.', schema: chartExamPageSchema },
  errors,
});

interface PatientChartRouterDeps {
  controller: PatientChartController;
  requireAuth: RequestHandler;
  requireDoctor: RequestHandler;
}

export function createPatientChartRouter({ controller, requireAuth, requireDoctor }: PatientChartRouterDeps): Router {
  const readLimit = limitRequests(120);
  const router = Router();
  const base = '/api/doctor/patients/:patientId';
  router.get(`${base}/summary`, readLimit, noStore, requireAuth, requireDoctor, controller.summary);
  router.get(`${base}/encounters`, readLimit, noStore, requireAuth, requireDoctor, controller.encounters);
  router.get(`${base}/exams`, readLimit, noStore, requireAuth, requireDoctor, controller.exams);
  return router;
}
