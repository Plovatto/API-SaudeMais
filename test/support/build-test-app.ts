import { createApp, type AppConfig } from '@/app.js';
import { captureLogger } from './capture-logger.js';
import type { Database } from '@/database/pg-client.js';
import { systemClock } from '@/lib/clock.js';
import { MailQueue } from '@/mail/index.js';
import { MemoryMailer } from './memory-mailer.js';
import { createModules, type ModulesDeps } from '@/modules/index.js';

export const TEST_CORS_ORIGIN = 'http://localhost:5173';

export interface Mailbox {
  mail: MailQueue;
  mailer: MemoryMailer;
}

const mailboxes = new WeakMap<object, Mailbox>();

export function mailboxOf(app: object): Mailbox {
  const mailbox = mailboxes.get(app);
  if (!mailbox) throw new Error('This app was not built by buildTestApp');
  return mailbox;
}

const noDatabase = new Proxy(
  {},
  {
    get() {
      throw new Error('This test app has no database; pass one to buildTestApp');
    },
  },
) as Database;

export function buildTestApp(overrides: Partial<AppConfig> = {}, deps: Partial<ModulesDeps> = {}) {
  const { logger, lines: logLines } = captureLogger();
  const config: AppConfig = {
    NODE_ENV: 'test',
    CORS_ORIGIN: TEST_CORS_ORIGIN,
    TRUST_PROXY_HOPS: 0,
    ...overrides,
  };
  const mailer = new MemoryMailer();
  const mail = new MailQueue(mailer, logger);
  const modules = createModules({
    db: noDatabase,
    mail,
    appUrl: 'https://app.saudemais.test',
    clock: systemClock,
    policy: { idleHours: 12, maxDays: 7, maxSessionsPerUser: 10 },
    ...deps,
  });
  const app = createApp({ config, logger, routers: modules.routers });
  mailboxes.set(app, { mail, mailer });

  return { app, logLines, modules, mailer, mail };
}
