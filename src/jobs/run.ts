import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import type pg from 'pg';
import { createDb, createPool, type Database } from '../database/pg-client.js';
import { createMailer, MailQueue } from '../mail/index.js';
import { createModulesFromEnv, objectStorageOf } from '../modules/index.js';
import { createResultImagesBackfill } from './result-images.js';
import { createSourceLocaleBackfill } from './source-locales.js';

const jobs: Record<string, (db: Database, pool: pg.Pool) => Promise<unknown>> = {
  maintenance: async (db) => {
    const mail = new MailQueue(createMailer(env, logger), logger);
    const { maintenance, email } = createModulesFromEnv(env, db, mail);
    await maintenance.runExclusive();
    await email.notifier.settled();
    await mail.drain();
  },
  'result-images': (db, pool) => createResultImagesBackfill(db, objectStorageOf(env)).runExclusive(pool),
  'source-locales': (db, pool) => createSourceLocaleBackfill(db).runExclusive(pool),
  'machine-translations': async (db, pool) => {
    const { prefill, translation } = createModulesFromEnv(env, db, new MailQueue(createMailer(env, logger), logger));
    try {
      await prefill.runExclusive(pool);
    } finally {
      await translation.close();
    }
  },
};

const [job = ''] = process.argv.slice(2);
const work = jobs[job];
if (!work) {
  logger.fatal({ job }, `Unknown job; available: ${Object.keys(jobs).join(', ')}`);
  process.exit(1);
}

const pool = createPool(env.DATABASE_URL);

try {
  await work(createDb(pool), pool);
} catch (err) {
  logger.fatal({ err, job }, 'Job failed');
  process.exitCode = 1;
} finally {
  await pool.end();
}
