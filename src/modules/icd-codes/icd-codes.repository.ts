import { and, asc, eq, or, sql } from 'drizzle-orm';
import { readSnapshot, type Database } from '../../database/pg-client.js';
import { icdCodes } from '../../database/schema/icd-codes.js';
import { pageOf, type Pagination } from '../../lib/pagination.js';
import { prefixPattern, unaccentMatch } from '../../lib/search.js';
import { ICD10_SYSTEM, ICD10_VERSION } from './icd-codes.catalog.js';

export const icdCodeColumns = {
  id: icdCodes.id,
  system: icdCodes.codeSystem,
  version: icdCodes.version,
  code: icdCodes.code,
  name: icdCodes.name,
};

export const currentIcd = and(eq(icdCodes.codeSystem, ICD10_SYSTEM), eq(icdCodes.version, ICD10_VERSION));

export function codeOf(search: string): string {
  const upper = search.toUpperCase().replace(/\s/g, '');
  return /^[A-Z][0-9]{3}$/.test(upper) ? `${upper.slice(0, 3)}.${upper.slice(3)}` : upper;
}

export class IcdCodesRepository {
  constructor(private readonly db: Database) {}

  search(search: string, pagination: Pagination) {
    const code = codeOf(search);
    const where = and(currentIcd, or(sql`${icdCodes.code} like ${prefixPattern(code)}`, unaccentMatch(icdCodes.name, search)));
    return this.db.transaction(async (tx) => {
      const query = tx
        .select(icdCodeColumns)
        .from(icdCodes)
        .where(where)
        .orderBy(
          sql`case when ${icdCodes.code} = ${code} then 0 when ${icdCodes.code} like ${prefixPattern(code)} then 1 else 2 end`,
          asc(icdCodes.code),
        )
        .$dynamic();
      return pageOf(query, pagination, () => tx.$count(icdCodes, where));
    }, readSnapshot);
  }
}
