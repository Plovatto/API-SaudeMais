import type pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '@/database/migrate.js';
import { createDb, type Database } from '@/database/pg-client.js';
import { FreeTextTranslator } from '@/modules/content-translations/content-translations.free-text.js';
import { saveMachineTranslation } from '@/modules/content-translations/content-translations.machine.js';
import { contentHash } from '@/modules/content-translations/content-translations.texts.js';
import { builtInGlossary, TranslationService, type Translator } from '@/translation/index.js';
import { fixedClock } from '../test/support/fixed-clock.js';
import { createCleanPool } from './support/pg-test-pool.js';

const TITLE = 'Vacinação contra a gripe';
const NEW_TITLE = 'Vacinação contra a gripe e a covid';

const slowTranslator: Translator = {
  version: 'slow-1',
  translate: (text, _from, to) => new Promise((resolve) => setTimeout(() => resolve(`[${to}] ${text}`), 20)),
  close: () => Promise.resolve(),
};

describe('machine translations on PostgreSQL', () => {
  let pool: pg.Pool;
  let db: Database;
  let id: string;

  beforeEach(async () => {
    pool = await createCleanPool();
    await runMigrations(pool);
    db = createDb(pool);
    const created = await pool.query<{ id: string }>(
      "insert into announcements (title, body, audience_roles) values ($1, 'A campanha começa na segunda-feira.', '{patient}') returning id",
      [TITLE],
    );
    id = created.rows[0]?.id ?? '';
  });

  afterEach(async () => {
    await pool.end();
  });

  const rows = () =>
    pool.query<{ text: string; origin: string; source_hash: string }>(
      "select text, origin, source_hash from content_translations where entity_id = $1 and field = 'title'",
      [id],
    );

  const translator = () =>
    new FreeTextTranslator(db, new TranslationService(slowTranslator), fixedClock(new Date('2026-11-20T12:00:00.000Z')));

  const titleOf = (text: string) => ({ entity: 'announcement' as const, id, field: 'title', text, sourceLocale: 'pt' as const });

  const save = (source: string) =>
    saveMachineTranslation(db, {
      entity: 'announcement',
      id,
      field: 'title',
      locale: 'en',
      source,
      sourceLocale: 'pt',
      text: `[en] ${source}`,
      glossaryHash: builtInGlossary.digestFor(source),
    });

  it('keeps one machine row when several servers translate the same text for the first time', async () => {
    const servers = Array.from({ length: 6 }, translator);

    const results = await Promise.allSettled(servers.map((server) => server.translate([titleOf(TITLE)], 'en')));
    await Promise.all(servers.map((server) => server.settled()));

    expect(results.every((result) => result.status === 'fulfilled')).toBe(true);
    const { rows: stored } = await rows();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ origin: 'machine', source_hash: contentHash(TITLE) });
  });

  it('never replaces a reviewed translation', async () => {
    await pool.query(
      `insert into content_translations (entity_type, entity_id, field, locale, text, origin, source_locale, source_hash)
       values ('announcement', $1, 'title', 'en', 'Flu shots', 'human', 'pt', $2)`,
      [id, '0'.repeat(64)],
    );

    const [served] = await translator().translate([titleOf(TITLE)], 'en');
    await Promise.all(Array.from({ length: 4 }, () => save(TITLE)));

    expect(served).toBe('Flu shots');
    const { rows: stored } = await rows();
    expect(stored).toEqual([{ text: 'Flu shots', origin: 'human', source_hash: '0'.repeat(64) }]);
  });

  it('leaves no row behind when the source is deleted while translations are written', async () => {
    const writes = Array.from({ length: 6 }, () => save(TITLE));

    const results = await Promise.allSettled([...writes, pool.query('delete from announcements where id = $1', [id])]);

    expect(results.every((result) => result.status === 'fulfilled')).toBe(true);
    expect((await rows()).rows).toEqual([]);
  });

  it('keeps no translation of the old text when the source changes during the writes', async () => {
    const writes = Array.from({ length: 6 }, () => save(TITLE));

    const results = await Promise.allSettled([
      ...writes,
      pool.query('update announcements set title = $2 where id = $1', [id, NEW_TITLE]),
    ]);

    expect(results.every((result) => result.status === 'fulfilled')).toBe(true);
    const { rows: stored } = await rows();
    expect(stored.filter((row) => row.source_hash === contentHash(TITLE))).toEqual([]);
  });
});
