import { Router, type RequestHandler } from 'express';
import { forbiddenResponse } from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { noStore } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import type { DoctorInsightsController } from './doctor-insights.controller.js';
import { doctorInsightsSchema, insightsQuery } from './doctor-insights.model.js';

const path = '/api/doctor/insights';

documentOperation({
  method: 'get',
  path,
  operationId: 'getDoctorInsights',
  tag: tags.doctor.name,
  summary: 'Ver os indicadores do médico',
  description:
    'Indicadores das consultas do médico logado nos últimos `days` dias completos (7, 30 ou 90, terminando ontem no fuso de São Paulo), com os mesmos números do período anterior de mesmo tamanho para as variações e uma série diária para os minigráficos: concluídas, taxa de faltas (faltas sobre concluídas mais faltas), taxa de cancelamento no total e por quem cancelou (paciente ou médico), mediana do tempo entre o pedido e a confirmação, ocupação da agenda (horários ocupados sobre os oferecidos pela agenda semanal atual, sem os dias de folga) e pacientes novos e de retorno. As consultas contam pelo dia em que começam. Os horários oferecidos usam a agenda semanal de hoje, porque mudanças antigas da agenda não ficam guardadas. Limite: 60 requisições por minuto por IP.',
  query: insightsQuery,
  success: { status: 200, description: 'Indicadores do período.', schema: doctorInsightsSchema },
  errors: { 403: forbiddenResponse },
});

interface DoctorInsightsRouterDeps {
  controller: DoctorInsightsController;
  requireAuth: RequestHandler;
  requireDoctor: RequestHandler;
}

export function createDoctorInsightsRouter({ controller, requireAuth, requireDoctor }: DoctorInsightsRouterDeps): Router {
  const router = Router();
  router.get(path, limitRequests(60), noStore, requireAuth, requireDoctor, controller.insights);
  return router;
}
