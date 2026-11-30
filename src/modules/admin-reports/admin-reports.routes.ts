import { Router, type RequestHandler } from 'express';
import { forbiddenResponse } from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { noStore } from '../../middleware/auth.js';
import { localeOf } from '../../middleware/locale.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import {
  adminInsightsSchema,
  adminOperationsSchema,
  adminReportSchema,
  DEFAULT_REPORT_DAYS,
  exportMediaTypes,
  LATEST_COMMENTS,
  MAX_REPORT_DAYS,
  TOP_DOCTORS,
  reportExportQuery,
  reportsQuery,
} from './admin-reports.model.js';
import type { AdminReportsService } from './admin-reports.service.js';

documentOperation({
  method: 'get',
  path: '/api/admin/reports',
  operationId: 'getAdminReports',
  tag: tags.administration.name,
  summary: 'Ver os relatórios',
  description: `Totais de consultas e exames que começam no período, pela situação atual, com cancelamentos por autor, taxa de faltas, série para gráfico e especialidades e exames mais procurados. Os dias seguem o fuso de São Paulo; sem datas, vale os últimos ${DEFAULT_REPORT_DAYS} dias até hoje, e o período tem no máximo ${MAX_REPORT_DAYS} dias. Só números: nada de dados pessoais, observações, motivos ou resultados. Limite: 30 requisições por minuto por IP.`,
  query: reportsQuery,
  success: { status: 200, description: 'Relatório do período.', schema: adminReportSchema },
  errors: { 403: forbiddenResponse },
});

documentOperation({
  method: 'get',
  path: '/api/admin/reports/insights',
  operationId: 'getAdminReportInsights',
  tag: tags.administration.name,
  summary: 'Ver os indicadores de uso',
  description: `Complementa \`GET /api/admin/reports\` com os mesmos períodos e regras: mapa de calor de horários de maior procura (dia da semana ISO e hora de início no fuso de São Paulo, sem cancelados nem expirados), antecedência dos agendamentos em faixas com a mediana, os ${TOP_DOCTORS} médicos com mais consultas, todas as unidades com agendamentos, todas as especialidades com consultas e seus desfechos, contas novas por intervalo, remarcações, a ocupação geral da grade e a tendência de satisfação por intervalo. Tudo lido no mesmo instante do banco. Só números e nomes de médicos, unidades e especialidades, sem dados de pacientes. Limite: 30 requisições por minuto por IP.`,
  query: reportsQuery,
  success: { status: 200, description: 'Indicadores do período.', schema: adminInsightsSchema },
  errors: { 403: forbiddenResponse },
});

documentOperation({
  method: 'get',
  path: '/api/admin/reports/operations',
  operationId: 'getAdminReportOperations',
  tag: tags.administration.name,
  summary: 'Ver os indicadores operacionais',
  description: `Complementa \`GET /api/admin/reports\` com os mesmos períodos e regras: por médico e por unidade, a ocupação da grade (consultas marcadas sobre vagas oferecidas pela grade semanal atual, dentro do horário da unidade e sem os dias de folga), faltas e taxa de faltas, cancelamentos tardios e a satisfação das avaliações (média, total, distribuição de 1 a 5 e etiquetas mais marcadas); a antecedência média por tipo; a satisfação geral; e os ${LATEST_COMMENTS} comentários mais recentes com médico, unidade, mês e nota, traduzidos para o idioma da requisição quando preciso. Tudo lido no mesmo instante do banco. Nunca identifica o paciente. Limite: 30 requisições por minuto por IP.`,
  query: reportsQuery,
  success: { status: 200, description: 'Indicadores operacionais do período.', schema: adminOperationsSchema },
  errors: { 403: forbiddenResponse },
});

documentOperation({
  method: 'get',
  path: '/api/admin/reports/export',
  operationId: 'exportAdminReport',
  tag: tags.administration.name,
  summary: 'Exportar os relatórios',
  description: `Gera o mesmo relatório de \`GET /api/admin/reports\`, com os mesmos períodos e regras, como arquivo para baixar: \`pdf\` para imprimir (resumo de consultas e exames, série por dia ou semana e especialidades e exames mais procurados, médicos e unidades, ocupação e faltas por médico e por unidade, antecedência média por tipo, satisfação por médico e por unidade e comentários mais recentes) ou \`xlsx\` para abrir em planilha (as mesmas seções, com números, datas e percentuais de verdade). Títulos, rótulos, nome do arquivo e formato de datas e números seguem o idioma da requisição (\`Accept-Language\`); nomes de unidades, especialidades e exames vêm na tradução revisada desse idioma quando existe, e os de médicos saem como cadastrados. Responde como anexo (\`Content-Disposition: attachment; filename=relatorio_<início>_a_<fim>.<formato>\`, ou \`report_<início>_to_<fim>.<formato>\` em inglês). Só números, nomes de médicos e unidades e comentários das avaliações, sem identificar pacientes. Limite: 20 arquivos por minuto por IP.`,
  query: reportExportQuery,
  success: {
    status: 200,
    description: 'Relatório no formato pedido.',
    file: {
      mediaTypes: [exportMediaTypes.pdf, exportMediaTypes.xlsx],
      disposition:
        'Sempre `attachment`, com o nome `relatorio_<primeiro dia>_a_<último dia>.<pdf ou xlsx>` (em inglês, `report_<primeiro dia>_to_<último dia>.<pdf ou xlsx>`).',
      example: 'attachment; filename=relatorio_2026-10-22_a_2026-11-20.pdf',
    },
  },
  errors: { 403: forbiddenResponse },
});

interface AdminReportsRouterDeps {
  service: AdminReportsService;
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
}

export function createAdminReportsRouter({ service, requireAuth, requireAdmin }: AdminReportsRouterDeps): Router {
  const reportsLimit = limitRequests(30);
  const report: RequestHandler = async (req, res) => {
    res.json(await service.report(reportsQuery.parse(req.query)));
  };
  const insights: RequestHandler = async (req, res) => {
    res.json(await service.insights(reportsQuery.parse(req.query)));
  };
  const operations: RequestHandler = async (req, res) => {
    res.json(await service.operations(reportsQuery.parse(req.query)));
  };
  const exportLimit = limitRequests(20);
  const exportReport: RequestHandler = async (req, res) => {
    const { fileName, content } = await service.export(reportExportQuery.parse(req.query), localeOf(req));
    res.attachment(fileName).send(content);
  };
  const router = Router();
  router.get('/api/admin/reports', reportsLimit, noStore, requireAuth, requireAdmin, report);
  router.get('/api/admin/reports/insights', reportsLimit, noStore, requireAuth, requireAdmin, insights);
  router.get('/api/admin/reports/operations', reportsLimit, noStore, requireAuth, requireAdmin, operations);
  router.get('/api/admin/reports/export', exportLimit, noStore, requireAuth, requireAdmin, exportReport);
  return router;
}
