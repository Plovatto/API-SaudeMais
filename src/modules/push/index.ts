import type { RequestHandler } from 'express';
import type { Database } from '../../database/pg-client.js';
import type { Clock } from '../../lib/clock.js';
import { defaultPushClient, PushNotifier, type PushClient } from './push.notifier.js';
import { PushRepository } from './push.repository.js';
import { createPushRouter } from './push.routes.js';
import { PushService, type PushConfig } from './push.service.js';

export type { PushClient, PushConfig };

interface PushModuleDeps {
  db: Database;
  clock: Clock;
  config?: PushConfig | null | undefined;
  client?: PushClient | undefined;
}

export function createPushModule({ db, clock, config = null, client = defaultPushClient }: PushModuleDeps) {
  const repository = new PushRepository(db);
  const service = new PushService(repository, clock, config);
  const notifier = new PushNotifier(repository, clock, config, client);
  const routerFor = (requireAuth: RequestHandler) => createPushRouter({ service, requireAuth });
  return { notifier, routerFor };
}
