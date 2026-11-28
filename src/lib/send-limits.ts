import { and, gte, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { Database } from '../database/pg-client.js';

export interface SendLimits {
  max: number;
  windowMs: number;
  minIntervalMs: number;
}

interface SentLog {
  table: PgTable;
  sentAt: AnyPgColumn;
  scope: SQL | undefined;
}

export async function withinSendLimits(
  db: Pick<Database, 'select'>,
  { table, sentAt, scope }: SentLog,
  now: Date,
  { max, windowMs, minIntervalMs }: SendLimits,
): Promise<boolean> {
  const windowSince = new Date(now.getTime() - windowMs);
  const recentSince = new Date(now.getTime() - minIntervalMs);
  const since = new Date(Math.min(windowSince.getTime(), recentSince.getTime()));
  const [counts] = await db
    .select({
      inWindow: sql<number>`count(*) filter (where ${sentAt} >= ${windowSince})::int`,
      recent: sql<number>`count(*) filter (where ${sentAt} > ${recentSince})::int`,
    })
    .from(table)
    .where(and(scope, gte(sentAt, since)));
  return counts !== undefined && counts.inWindow < max && counts.recent === 0;
}
