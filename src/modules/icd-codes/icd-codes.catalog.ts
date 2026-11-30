import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { and, eq } from 'drizzle-orm';
import type { Database } from '../../database/pg-client.js';
import { icdCodes, type IcdCodeSystem } from '../../database/schema/icd-codes.js';

export const ICD10_SYSTEM: IcdCodeSystem = 'ICD-10';
export const ICD10_VERSION = 'DATASUS-2008';

const CHUNK = 1000;
const catalogFile = new URL('./cid10-datasus-2008.tsv.gz', import.meta.url);

export interface IcdEntry {
  code: string;
  name: string;
}

export function parseIcdCatalog(content: string): IcdEntry[] {
  return content
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [code = '', name = ''] = line.split('\t');
      return { code, name };
    });
}

export async function readIcd10Catalog(): Promise<IcdEntry[]> {
  return parseIcdCatalog(gunzipSync(await readFile(catalogFile)).toString('utf8'));
}

export async function ensureIcdCatalog(
  db: Database,
  entries: readonly IcdEntry[],
  { system = ICD10_SYSTEM, version = ICD10_VERSION } = {},
): Promise<number> {
  const scope = and(eq(icdCodes.codeSystem, system), eq(icdCodes.version, version));
  if ((await db.$count(icdCodes, scope)) >= entries.length) return 0;
  return db.transaction(async (tx) => {
    let inserted = 0;
    for (let start = 0; start < entries.length; start += CHUNK) {
      const rows = await tx
        .insert(icdCodes)
        .values(entries.slice(start, start + CHUNK).map((entry) => ({ codeSystem: system, version, ...entry })))
        .onConflictDoNothing({ target: [icdCodes.codeSystem, icdCodes.version, icdCodes.code] })
        .returning({ id: icdCodes.id });
      inserted += rows.length;
    }
    return inserted;
  });
}

export async function loadIcd10Catalog(db: Database): Promise<number> {
  return ensureIcdCatalog(db, await readIcd10Catalog());
}
