import type { RequestHandler } from 'express';
import type { Database } from '../../database/pg-client.js';
import type { AiProvider } from '../../lib/ai/provider.js';
import type { Clock } from '../../lib/clock.js';
import { createAssistantController } from './assistant.controller.js';
import { AssistantRepository } from './assistant.repository.js';
import { createAssistantRouter } from './assistant.routes.js';
import { AssistantService } from './assistant.service.js';
import { suggestRepliesTool, ToolRegistry } from './assistant.tools.js';
import { registerHelpTools, type HelpServices } from './tools/index.js';

export interface AssistantConfig {
  enabled: boolean;
  provider?: AiProvider;
}

interface AssistantModuleDeps {
  db: Database;
  clock: Clock;
  requireAuth: RequestHandler;
  config?: AssistantConfig;
  help?: HelpServices;
}

export function createAssistantModule({ db, clock, requireAuth, config, help }: AssistantModuleDeps) {
  if (config?.enabled && !config.provider) throw new Error('The assistant is enabled without an AI provider');
  const tools = new ToolRegistry().register(suggestRepliesTool);
  if (help) registerHelpTools(tools, help);
  const service = new AssistantService(
    new AssistantRepository(db),
    clock,
    tools,
    config?.enabled && config.provider ? config.provider : null,
  );
  const router = createAssistantRouter({ controller: createAssistantController(service), requireAuth });
  return { tools, service, router };
}
