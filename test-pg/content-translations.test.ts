import type pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '@/database/migrate.js';
import { createDb, type Database } from '@/database/pg-client.js';
import { saveTranslations } from '@/modules/content-translations/content-translations.repository.js';
import { createCleanPool } from './support/pg-test-pool.js';

describe('content translations on PostgreSQL', () => {
  let pool: pg.Pool;
  let db: Database;
  let specialtyId: string;

  beforeEach(async () => {
    pool = await createCleanPool();
    await runMigrations(pool);
    db = createDb(pool);
    const created = await pool.query<{ id: string }>(
      "insert into specialties (name, council) values ('Cardiologia', 'CRM') returning id",
    );
    specialtyId = created.rows[0]?.id ?? '';
  });

  afterEach(async () => {
    await pool.end();
  });

  const save = (text: string) =>
    db.transaction((tx) =>
      saveTranslations(tx, {
        entity: 'specialty',
        id: specialtyId,
        sourceLocale: 'pt',
        source: { name: 'Cardiologia' },
        texts: { en: { name: text } },
      }),
    );

  const stored = () =>
    pool.query<{ text: string; origin: string }>(
      'select text, origin from content_translations where entity_id = $1',
      [specialtyId],
    );

  it('keeps one row when concurrent writers upsert the same translation', async () => {
    const texts = Array.from({ length: 8 }, (_, index) => `Cardiology ${index}`);

    const results = await Promise.allSettled(texts.map(save));

    expect(results.every((result) => result.status === 'fulfilled')).toBe(true);
    const { rows } = await stored();
    expect(rows).toHaveLength(1);
    expect(texts).toContain(rows[0]?.text);
  });

  it('replaces a machine row with the reviewed text and bumps updated_at', async () => {
    await pool.query(
      `insert into content_translations (entity_type, entity_id, field, locale, text, origin, source_locale, source_hash, updated_at)
       values ('specialty', $1, 'name', 'en', 'Cardio', 'machine', 'pt', $2, now() - interval '1 day')`,
      [specialtyId, '0'.repeat(64)],
    );

    await save('Cardiology');

    const { rows } = await pool.query<{ text: string; origin: string; fresh: boolean }>(
      "select text, origin, updated_at > now() - interval '1 minute' as fresh from content_translations where entity_id = $1",
      [specialtyId],
    );
    expect(rows).toEqual([{ text: 'Cardiology', origin: 'human', fresh: true }]);
  });

  it('removes the translations of a deleted row in the same transaction', async () => {
    await save('Cardiology');

    await pool.query('delete from specialties where id = $1', [specialtyId]);

    expect((await stored()).rows).toEqual([]);
  });
});
