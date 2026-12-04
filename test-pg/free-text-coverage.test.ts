import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '@/database/migrate.js';
import { createDb, type Database } from '@/database/pg-client.js';
import {
  hashedField,
  saveMachineTranslation,
  type FreeTextEntity,
} from '@/modules/content-translations/content-translations.machine.js';
import { builtInGlossary } from '@/translation/index.js';
import { createCleanPool } from './support/pg-test-pool.js';

const HASH = 'a'.repeat(64);

describe('free text translation coverage on PostgreSQL', () => {
  let pool: pg.Pool;
  let db: Database;

  beforeAll(async () => {
    pool = await createCleanPool();
    await runMigrations(pool);
    db = createDb(pool);
  });

  afterAll(async () => {
    await pool.end();
  });

  const insert = (entity: string, field: string, length = 20, id = '0190a5d2-6b7e-7c3a-9f1e-2d4c6b8a0e13') =>
    pool.query(
      `insert into content_translations (entity_type, entity_id, field, locale, text, origin, source_locale, source_hash, glossary_hash)
       values ($1, $2, $3, 'en', $4, 'machine', 'pt', $5, $5)
       on conflict (entity_type, entity_id, field, locale) do update set text = excluded.text`,
      [entity, id, field, 'a'.repeat(length), HASH],
    );

  const save = (entity: FreeTextEntity, id: string, field: string, source: string) =>
    saveMachineTranslation(db, {
      entity,
      id,
      field,
      locale: 'en',
      source,
      sourceLocale: 'pt',
      text: `[en] ${source}`,
      glossaryHash: builtInGlossary.digestFor(source),
    });

  const stored = (id: string) =>
    pool.query<{ field: string; text: string }>(
      'select field, text from content_translations where entity_id = $1 order by field',
      [id],
    );

  it('accepts the new free text fields with their own length limits and refuses unknown ones', async () => {
    await insert('exam_result', `report:${HASH}`, 15000);
    for (const prefix of ['item', 'value', 'image', 'range']) await insert('exam_result', `${prefix}:${HASH}`, 2000);
    await insert('medication', 'dose');
    for (const field of ['note', 'revoke_reason', `medication:${HASH}`, `dosage:${HASH}`, `instructions:${HASH}`, `quantity:${HASH}`]) {
      await insert('clinical_document', field);
    }
    await insert('assistant_message', 'text', 12000);
    await insert('assistant_message', `card:${HASH}`);
    await insert('assistant_message', `suggestion:${HASH}`);
    await insert('audit_log', 'title');
    await insert('audit_log', 'name');

    await expect(insert('exam_result', `report:${HASH}`, 20001)).rejects.toThrow(/content_translations_field_check/);
    await expect(insert('exam_result', `value:${HASH}`, 2001)).rejects.toThrow(/content_translations_field_check/);
    await expect(insert('exam_result', `unit:${HASH}`)).rejects.toThrow(/content_translations_field_check/);
    await expect(insert('clinical_document', 'patient_address')).rejects.toThrow(/content_translations_field_check/);
    await expect(insert('assistant_message', `card:${HASH}`, 2001)).rejects.toThrow(/content_translations_field_check/);
    await expect(insert('audit_log', 'body')).rejects.toThrow(/content_translations_field_check/);
    await expect(
      pool.query(
        `insert into content_translations (entity_type, entity_id, field, locale, text, origin, source_locale, source_hash)
         values ('audit_log', $1, 'title', 'en', 'Reviewed', 'human', 'pt', $2)`,
        ['0190a5d2-6b7e-7c3a-9f1e-2d4c6b8a0e14', HASH],
      ),
    ).rejects.toThrow(/content_translations_machine_only_check/);
  });

  it('caches an audit title only while it matches the log and drops it with the log', async () => {
    const created = await pool.query<{ id: string }>(
      `insert into audit_logs (actor_type, action, entity_type, metadata)
       values ('system', 'announcement.deleted', 'announcement', '{"title": "Vacinação contra a gripe"}') returning id`,
    );
    const id = created.rows[0]?.id ?? '';

    expect(await save('audit_log', id, 'title', 'Vacinação contra a gripe')).toBe(true);
    expect(await save('audit_log', id, 'name', 'Vacinação contra a gripe')).toBe(false);
    expect(await save('audit_log', id, 'title', 'Outro aviso')).toBe(false);
    expect((await stored(id)).rows).toEqual([{ field: 'title', text: '[en] Vacinação contra a gripe' }]);

    await pool.query('delete from audit_logs where id = $1', [id]);

    expect((await stored(id)).rows).toEqual([]);
  });

  it('caches assistant texts found in the message and drops them with the conversation', async () => {
    const user = await pool.query<{ id: string }>(
      "insert into users (full_name, email, password_hash) values ('Ana Silva', 'ana.assistente@email.com', 'x') returning id",
    );
    const conversation = await pool.query<{ id: string }>(
      "insert into assistant_conversations (user_id, mode, role) values ($1, 'help', 'patient') returning id",
      [user.rows[0]?.id],
    );
    const card = { type: 'list', title: 'Próximos agendamentos', items: [{ id: '1', title: 'Cardiologia', badge: { label: 'Confirmada', tone: 'success' } }] };
    const message = await pool.query<{ id: string }>(
      `insert into assistant_messages (conversation_id, author, parts, text, cards, suggestions)
       values ($1, 'model', '[]', 'Você tem uma consulta amanhã.', $2, '["Remarcar"]') returning id`,
      [conversation.rows[0]?.id, JSON.stringify([card])],
    );
    const id = message.rows[0]?.id ?? '';

    expect(await save('assistant_message', id, 'text', 'Você tem uma consulta amanhã.')).toBe(true);
    expect(await save('assistant_message', id, hashedField('card', 'Confirmada'), 'Confirmada')).toBe(true);
    expect(await save('assistant_message', id, hashedField('suggestion', 'Remarcar'), 'Remarcar')).toBe(true);
    expect(await save('assistant_message', id, hashedField('card', 'Cancelada'), 'Cancelada')).toBe(false);
    expect(await save('assistant_message', id, hashedField('card', 'Remarcar'), 'Remarcar')).toBe(false);
    expect((await stored(id)).rows).toHaveLength(3);

    await pool.query('delete from assistant_conversations where id = $1', [conversation.rows[0]?.id]);

    expect((await stored(id)).rows).toEqual([]);
  });
});
