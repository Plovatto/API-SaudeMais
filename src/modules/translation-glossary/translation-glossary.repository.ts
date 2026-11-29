import { asc, eq, sql } from 'drizzle-orm';
import { readSnapshot, type Database, type Transaction } from '../../database/pg-client.js';
import { translationGlossaryEntries, translationGlossaryTerms } from '../../database/schema/translation-glossary.js';
import { translationLanguages, type TranslationLanguage } from '../../translation/languages.js';
import { fold } from '../../translation/text.js';
import type { GlossaryTerms } from './translation-glossary.model.js';

const GLOSSARY_LOCK = 727_007;

const entries = translationGlossaryEntries;
const terms = translationGlossaryTerms;

export interface StoredEntry {
  id: string;
  builtInKey: string | null;
  active: boolean;
  terms: GlossaryTerms | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface GlossarySnapshot {
  fingerprint: string;
  entries: StoredEntry[];
}

const termColumns = { entryId: terms.entryId, language: terms.language, term: terms.term };
const termOrder = [asc(terms.entryId), asc(terms.language), asc(terms.position)];

type EntryRow = Omit<StoredEntry, 'terms'>;

const entryColumns = {
  id: entries.id,
  builtInKey: entries.builtInKey,
  active: entries.active,
  createdAt: entries.createdAt,
  updatedAt: entries.updatedAt,
};

function grouped(rows: readonly EntryRow[], termRows: readonly { entryId: string; language: TranslationLanguage; term: string }[]) {
  const byEntry = new Map<string, GlossaryTerms>();
  for (const row of termRows) {
    const current = byEntry.get(row.entryId) ?? { pt: [], en: [], es: [] };
    current[row.language].push(row.term);
    byEntry.set(row.entryId, current);
  }
  return rows.map((row) => ({ ...row, terms: byEntry.get(row.id) ?? null }));
}

async function fingerprintOf(db: Pick<Database, 'execute'>): Promise<string> {
  const { rows } = (await db.execute<{ value: string }>(sql`
    select md5(
      coalesce(string_agg(id::text || ':' || active::text || ':' || extract(epoch from updated_at)::text, ',' order by id), '')
      || '#' || (select count(*) from ${terms})::text
    ) as value
    from ${entries}`)) as { rows: { value: string }[] };
  return rows[0]?.value ?? '';
}

export class TranslationGlossaryRepository {
  constructor(private readonly db: Database) {}

  transaction<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.db.transaction(work);
  }

  fingerprint(): Promise<string> {
    return fingerprintOf(this.db);
  }

  snapshot(): Promise<GlossarySnapshot> {
    return this.db.transaction(async (tx) => {
      const fingerprint = await fingerprintOf(tx);
      const rows = await tx.select(entryColumns).from(entries).orderBy(asc(entries.createdAt), asc(entries.id));
      const termRows = await tx.select(termColumns).from(terms).orderBy(...termOrder);
      return { fingerprint, entries: grouped(rows, termRows) };
    }, readSnapshot);
  }

  async lockWrites(tx: Transaction): Promise<void> {
    await tx.execute(sql`select pg_advisory_xact_lock(${GLOSSARY_LOCK}, 0)`);
  }

  count(tx: Transaction): Promise<number> {
    return tx.$count(entries);
  }

  async lock(tx: Transaction, id: string): Promise<StoredEntry | undefined> {
    const [row] = await tx.select(entryColumns).from(entries).where(eq(entries.id, id)).for('update');
    if (!row) return undefined;
    const termRows = await tx.select(termColumns).from(terms).where(eq(terms.entryId, id)).orderBy(...termOrder);
    return grouped([row], termRows)[0];
  }

  async insert(
    tx: Transaction,
    values: { builtInKey: string | null; active: boolean; actorId: string },
  ): Promise<EntryRow> {
    const [row] = await tx
      .insert(entries)
      .values({ builtInKey: values.builtInKey, active: values.active, createdBy: values.actorId, updatedBy: values.actorId })
      .returning(entryColumns);
    if (!row) throw new Error('Insert into translation_glossary_entries returned no row');
    return row;
  }

  async touch(tx: Transaction, id: string, changes: { active?: boolean; actorId: string }): Promise<EntryRow> {
    const [row] = await tx
      .update(entries)
      .set({ ...(changes.active !== undefined && { active: changes.active }), updatedBy: changes.actorId })
      .where(eq(entries.id, id))
      .returning(entryColumns);
    if (!row) throw new Error('Update of translation_glossary_entries returned no row');
    return row;
  }

  async replaceTerms(tx: Transaction, entryId: string, values: GlossaryTerms | null): Promise<void> {
    await tx.delete(terms).where(eq(terms.entryId, entryId));
    if (!values) return;
    const rows = translationLanguages.flatMap((language) =>
      values[language].map((term, position) => ({ entryId, language, position, term, folded: fold(term) })),
    );
    await tx.insert(terms).values(rows);
  }

  async remove(tx: Transaction, id: string): Promise<void> {
    await tx.delete(entries).where(eq(entries.id, id));
  }
}
