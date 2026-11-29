import type pg from 'pg';
import { logger } from '../config/logger.js';

interface LockRow {
  acquired: boolean;
}

export async function runWithSessionLock<T>(
  pool: pg.Pool,
  lock: number,
  name: string,
  run: () => Promise<T>,
): Promise<T | undefined> {
  const client = await pool.connect();
  try {
    const { rows } = await client.query<LockRow>('select pg_try_advisory_lock($1, 0) as acquired', [lock]);
    if (!rows[0]?.acquired) {
      logger.warn(`${name} skipped: another run is in progress`);
      return undefined;
    }
    try {
      const report = await run();
      logger.info({ report }, `${name} finished`);
      return report;
    } finally {
      await client.query('select pg_advisory_unlock($1, 0)', [lock]);
    }
  } finally {
    client.release();
  }
}
