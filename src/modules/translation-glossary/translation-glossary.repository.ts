import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { readSnapshot, type Database } from '../../database/pg-client.js';
import { examTypes, specialties, units } from '../../database/schema/catalog.js';
import { contentTranslations } from '../../database/schema/content-translations.js';
import type { CatalogName, CatalogSnapshot } from './translation-glossary.generation.js';

const ct = contentTranslations;

const catalogTables = [
  { entity: 'specialty', table: specialties },
  { entity: 'unit', table: units },
  { entity: 'exam_type', table: examTypes },
] as const;

const catalogEntities = catalogTables.map(({ entity }) => entity);

const activeNames = sql.join(
  catalogTables.map(
    ({ entity, table }) => sql`
      select ${entity}::text as entity, ${table.id} as id, ${table.name}::text as name, ${table.sourceLocale} as "sourceLocale"
        from ${table}
       where ${table.isActive}`,
  ),
  sql` union all `,
);

const nameTranslations = and(inArray(ct.entityType, catalogEntities), eq(ct.field, 'name'));

export interface GlossarySnapshot extends CatalogSnapshot {
  fingerprint: string;
}

async function fingerprintOf(db: Pick<Database, 'execute'>): Promise<string> {
  const { rows } = (await db.execute<{ value: string }>(sql`
    select md5(coalesce(string_agg(part, ',' order by part), '')) as value from (
      select entity || ':' || id::text || ':' || "sourceLocale" || ':' || name as part from (${activeNames}) names
      union all
      select ${ct.entityType} || ':' || ${ct.entityId}::text || ':' || ${ct.locale}
             || ':' || ${ct.sourceHash} || ':' || ${ct.text}
        from ${ct}
       where ${nameTranslations} and ${ct.origin} = 'human'
    ) parts`)) as { rows: { value: string }[] };
  return rows[0]?.value ?? '';
}

export class TranslationGlossaryRepository {
  constructor(private readonly db: Database) {}

  fingerprint(): Promise<string> {
    return fingerprintOf(this.db);
  }

  snapshot(): Promise<GlossarySnapshot> {
    return this.db.transaction(async (tx) => {
      const fingerprint = await fingerprintOf(tx);
      const { rows: names } = (await tx.execute<CatalogName>(sql`${activeNames} order by entity, id`)) as {
        rows: CatalogName[];
      };
      const translations = await tx
        .select({
          entity: ct.entityType,
          id: ct.entityId,
          locale: ct.locale,
          text: ct.text,
          origin: ct.origin,
          sourceHash: ct.sourceHash,
        })
        .from(ct)
        .where(nameTranslations)
        .orderBy(asc(ct.entityType), asc(ct.entityId), asc(ct.locale));
      return { fingerprint, names, translations };
    }, readSnapshot);
  }
}
