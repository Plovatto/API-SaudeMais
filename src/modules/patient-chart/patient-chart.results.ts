import { desc, eq, inArray } from 'drizzle-orm';
import type { Transaction } from '../../database/pg-client.js';
import { examResults, examResultVersions } from '../../database/schema/exam-results.js';

export interface ResultArrival {
  version: number;
  amended: boolean;
  receivedAt: string;
}

export async function latestResults(tx: Transaction, examIds: readonly string[]): Promise<Map<string, ResultArrival>> {
  if (examIds.length === 0) return new Map();
  const rows = await tx
    .selectDistinctOn([examResults.bookingId], {
      examId: examResults.bookingId,
      version: examResultVersions.version,
      status: examResultVersions.status,
      receivedAt: examResultVersions.receivedAt,
    })
    .from(examResultVersions)
    .innerJoin(examResults, eq(examResults.id, examResultVersions.resultId))
    .where(inArray(examResults.bookingId, [...examIds]))
    .orderBy(examResults.bookingId, desc(examResultVersions.version));
  return new Map(
    rows.map(({ examId, version, status, receivedAt }) => [
      examId,
      { version, amended: status === 'amended', receivedAt: receivedAt.toISOString() },
    ]),
  );
}
