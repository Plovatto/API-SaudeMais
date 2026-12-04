import type { RequestHandler } from 'express';
import type { Database } from '../../database/pg-client.js';
import type { AiProvider } from '../../lib/ai/provider.js';
import type { Clock } from '../../lib/clock.js';
import type { AdminReportsService } from '../admin-reports/admin-reports.service.js';
import type { FreeTextTranslator } from '../content-translations/content-translations.free-text.js';
import { createAssistantController } from './assistant.controller.js';
import { AssistantRepository } from './assistant.repository.js';
import { createAssistantRouter } from './assistant.routes.js';
import { AssistantService } from './assistant.service.js';
import { suggestRepliesTool, ToolRegistry } from './assistant.tools.js';
import { reportsSourceOf } from './reports/reports.data.js';
import { createReportsSummaryRouter } from './reports/reports.routes.js';
import { ReportsSummaryService } from './reports/reports.summary.js';
import { registerReportTools } from './reports/reports.tools.js';
import { registerHelpTools, type HelpServices } from './tools/index.js';

export interface AssistantConfig {
  enabled: boolean;
  provider?: AiProvider;
}

interface AssistantModuleDeps {
  db: Database;
  clock: Clock;
  requireAuth: RequestHandler;
  reports: AdminReportsService;
  freeText: FreeTextTranslator;
  config?: AssistantConfig;
  help?: HelpServices;
}

export function createAssistantModule({ db, clock, requireAuth, reports, freeText, config, help }: AssistantModuleDeps) {
  if (config?.enabled && !config.provider) throw new Error('The assistant is enabled without an AI provider');
  const source = reportsSourceOf(reports);
  const tools = registerReportTools(new ToolRegistry().register(suggestRepliesTool), source);
  if (help) registerHelpTools(tools, help);
  const repository = new AssistantRepository(db);
  const provider = config?.enabled && config.provider ? config.provider : null;
  const service = new AssistantService(repository, clock, tools, provider, freeText);
  const summary = new ReportsSummaryService(service, repository, clock, source, provider);
  const router = createAssistantRouter({ controller: createAssistantController(service), requireAuth }).use(
    createReportsSummaryRouter({ service: summary, requireAuth }),
  );
  return { tools, service, summary, router };
}
