import '../../../docs/zod-extend.js';
import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import { forbiddenResponse } from '../../../docs/common-schemas.js';
import { documentOperation } from '../../../docs/operation.js';
import { registry } from '../../../docs/registry.js';
import { tags } from '../../../docs/tags.js';
import { MINUTE } from '../../../lib/time.js';
import { authOf, createRequireRole, noStore } from '../../../middleware/auth.js';
import { limitRequests } from '../../../middleware/rate-limit.js';
import { MAX_REPORT_DAYS } from '../../admin-reports/admin-reports.model.js';
import { periodShape, withPeriodRules } from '../../doctors/doctors.model.js';
import { ASSISTANT_DAILY_LIMITS, assistantMessageSchema, assistantUsageSchema } from '../assistant.model.js';
import { assistantErrorDoc } from '../assistant.routes.js';
import { MAX_INSIGHTS, MIN_INSIGHTS, type ReportsSummaryService } from './reports.summary.js';

const path = '/api/assistant/reports/summary';
export const SUMMARIES_PER_MINUTE = 20;

export const reportsSummaryRequestSchema = registry.register(
  'AssistantReportsSummaryRequest',
  withPeriodRules(z.strictObject(periodShape), MAX_REPORT_DAYS).openapi({
    description: `Período do resumo, no fuso de São Paulo, com no máximo ${MAX_REPORT_DAYS} dias e terminando até hoje.`,
    example: { from: '2026-11-01', to: '2026-11-20' },
  }),
);

export const reportsSummarySchema = registry.register(
  'AssistantReportsSummary',
  z.object({
    message: assistantMessageSchema.openapi({ description: 'Mensagem do assistente com o cartão `insights`.' }),
    usage: assistantUsageSchema,
  }),
);

documentOperation({
  method: 'post',
  path,
  operationId: 'summarizeAssistantReports',
  tag: tags.assistant.name,
  summary: 'Resumir o que mudou nos relatórios',
  description: `Compara os principais indicadores do período (consultas, exames, taxas de cancelamento e de faltas, contas novas, nota média, ocupação da grade, antecedência mediana e remarcações) com o período anterior de mesmo tamanho, escolhe no servidor as maiores variações e pede ao modelo, sem ferramentas, que as escreva em ${MIN_INSIGHTS} a ${MAX_INSIGHTS} tópicos no idioma da requisição. Os números são sempre calculados no servidor e o tom (positivo, negativo ou neutro) vem da direção boa de cada indicador; se o modelo falhar ou responder fora do formato, os tópicos saem de um texto padrão. A resposta vira uma mensagem com o cartão \`insights\` na conversa de relatórios. O resumo fica em memória por período, idioma e dia de São Paulo: repetir no mesmo dia não chama o modelo nem conta no limite; um resumo novo conta 1 no limite diário de ${ASSISTANT_DAILY_LIMITS.reports} dos relatórios, devolvido se a gravação falhar. Só para administradores com o aviso aceito. Limite: ${SUMMARIES_PER_MINUTE} resumos por minuto por conta.`,
  body: reportsSummaryRequestSchema,
  success: { status: 200, description: 'Mensagem com o resumo e uso do dia.', schema: reportsSummarySchema },
  errors: {
    403: forbiddenResponse,
    409: assistantErrorDoc(
      'Falta aceitar o aviso de primeiro uso (`ASSISTANT_CONSENT_REQUIRED`), outra mensagem da conversa de relatórios ainda está em andamento (`ASSISTANT_BUSY`) ou a conversa foi apagada durante o resumo (`ASSISTANT_CONVERSATION_RESET`).',
      'consentRequired',
    ),
    429: assistantErrorDoc(
      'Limite de mensagens do dia atingido (`ASSISTANT_DAILY_LIMIT`) ou muitas requisições seguidas (`TOO_MANY_REQUESTS`).',
      'dailyLimit',
    ),
    503: assistantErrorDoc('O assistente está desligado no servidor (`ASSISTANT_DISABLED`).', 'disabled'),
  },
});

interface ReportsSummaryRouterDeps {
  service: ReportsSummaryService;
  requireAuth: RequestHandler;
}

export function createReportsSummaryRouter({ service, requireAuth }: ReportsSummaryRouterDeps): Router {
  const byAccount = limitRequests(SUMMARIES_PER_MINUTE, MINUTE, { keyGenerator: (req: Request) => authOf(req).user.id });
  const summarize: RequestHandler = async (req, res) => {
    res.json(await service.summarize(authOf(req).user.id, reportsSummaryRequestSchema.parse(req.body)));
  };
  return Router().post(path, limitRequests(60), noStore, requireAuth, createRequireRole('admin'), byAccount, summarize);
}
