import { Router, type RequestHandler } from 'express';
import { errorResponse } from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { noStore } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import { patientParams } from '../exam-results/exam-results.model.js';
import type { PatientChartController } from './patient-chart.controller.js';
import { noCareLink } from './patient-chart.messages.js';
import { CARE_LINK_DAYS, patientSummarySchema, TIMELINE_PAGE, timelinePageSchema, timelineQuery } from './patient-chart.model.js';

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

documentOperation({
  method: 'get',
  path: `${path}/timeline`,
  operationId: 'listDoctorPatientTimeline',
  tag: tags.doctor.name,
  summary: 'Ver a linha do tempo de um paciente',
  description: `Histórico do paciente \`patientId\`, do mais recente para o mais antigo, juntando consultas com qualquer médico da clínica (data, especialidade, médico, tipo e situação), exames agendados, chegadas de resultados (sem os valores, que seguem a regra de \`GET /api/doctor/patients/{patientId}/exam-results\`) medidas registradas nas consultas, registros de atendimento (queixa, achados, plano e orientações, com o médico autor), pedidos de exame (tipo, situação \`requested\`, \`scheduled\` ou \`done\` e o exame que os atendeu) e recomendações de retorno (data prevista e situação). Os textos livres vêm traduzidos para o idioma pedido. Registros, pedidos e retornos de outros médicos só aparecem para quem atendeu o paciente nos últimos 30 dias (a mesma regra de \`GET /api/appointments/{id}/record\`); os do próprio médico aparecem sempre. Cada registro mostrado fica na auditoria como \`clinical_note.read\`. Cada item traz \`type\` e os campos do tipo. Os dados de cancelamento só aparecem nas consultas do médico logado. A paginação é por cursor, estável mesmo com novos registros: envie em \`cursor\` o \`nextCursor\` da resposta anterior até ele vir nulo; cursor alterado responde 400. Até ${TIMELINE_PAGE} itens por resposta. ${careLink}`,
  params: patientParams,
  query: timelineQuery,
  success: { status: 200, description: 'Página da linha do tempo.', schema: timelinePageSchema },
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
  router.get(`${base}/timeline`, readLimit, noStore, requireAuth, requireDoctor, controller.timeline);
  return router;
}
