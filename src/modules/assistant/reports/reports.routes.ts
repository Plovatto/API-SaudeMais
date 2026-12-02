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
    description: `Period of the summary, in São Paulo time zone, spanning at most ${MAX_REPORT_DAYS} days and ending today at the latest.`,
    example: { from: '2026-11-01', to: '2026-11-20' },
  }),
);

export const reportsSummarySchema = registry.register(
  'AssistantReportsSummary',
  z.object({
    message: assistantMessageSchema.openapi({ description: 'Assistant message with the `insights` card.' }),
    usage: assistantUsageSchema,
  }),
);

documentOperation({
  method: 'post',
  path,
  operationId: 'summarizeAssistantReports',
  tag: tags.assistant.name,
  summary: 'Summarize what changed in the reports',
  description: `Compares the period's main indicators (appointments, exams, cancellation and no-show rates, new accounts, average rating, schedule occupancy, median lead time and reschedules) with the previous period of the same length, picks the largest changes on the server and asks the model, without tools, to write them as ${MIN_INSIGHTS} to ${MAX_INSIGHTS} bullet points in the request language. The numbers are always computed on the server and the tone (positive, negative or neutral) comes from the good direction of each indicator; if the model fails or answers outside the format, the bullet points come from default text. The response becomes a message with the \`insights\` card in the reports conversation. The summary is kept in memory per period, language and São Paulo day: repeating it on the same day does not call the model or count toward the limit; a new summary counts 1 toward the reports daily limit of ${ASSISTANT_DAILY_LIMITS.reports}, given back if saving fails. Only for administrators who have accepted the notice. Limit: ${SUMMARIES_PER_MINUTE} summaries per minute per account.`,
  body: reportsSummaryRequestSchema,
  success: { status: 200, description: 'Message with the summary and usage for the day.', schema: reportsSummarySchema },
  errors: {
    403: forbiddenResponse,
    409: assistantErrorDoc(
      'The first-use notice has not been accepted (`ASSISTANT_CONSENT_REQUIRED`), another message in the reports conversation is still in progress (`ASSISTANT_BUSY`) or the conversation was deleted during the summary (`ASSISTANT_CONVERSATION_RESET`).',
      'consentRequired',
    ),
    429: assistantErrorDoc(
      'Daily message limit reached (`ASSISTANT_DAILY_LIMIT`) or too many requests in a row (`TOO_MANY_REQUESTS`).',
      'dailyLimit',
    ),
    503: assistantErrorDoc('The assistant is turned off on the server (`ASSISTANT_DISABLED`).', 'disabled'),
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
