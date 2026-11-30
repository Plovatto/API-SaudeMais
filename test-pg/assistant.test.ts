import type pg from 'pg';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '@/database/migrate.js';
import { createDb, type Database } from '@/database/pg-client.js';
import { AssistantRepository } from '@/modules/assistant/assistant.repository.js';
import { calling, callTo, registerTestActions, ScriptedProvider, text } from '../test/support/assistant.js';
import { buildTestApp } from '../test/support/build-test-app.js';
import { fixedClock } from '../test/support/fixed-clock.js';
import { as, createPatient, START } from '../test/support/users.js';
import { createCleanPool } from './support/pg-test-pool.js';

const EMAIL = 'assistente.pg@email.com';
const help = { mode: 'help' as const, role: 'patient' as const };

describe('assistant on PostgreSQL', () => {
  let pool: pg.Pool;
  let db: Database;
  let userId: string;

  const appOver = () => {
    const provider = new ScriptedProvider();
    const context = buildTestApp({}, { db, clock: fixedClock(START), assistant: { enabled: true, provider } });
    return { ...context, provider, actions: registerTestActions(context.modules.assistant.tools) };
  };

  beforeEach(async () => {
    pool = await createCleanPool();
    await runMigrations(pool);
    db = createDb(pool);
    await createPatient({ auth: appOver().modules.users.service }, EMAIL);
    userId = (await pool.query<{ id: string }>('select id from users where email = $1', [EMAIL])).rows[0]?.id ?? '';
  });

  afterEach(async () => {
    await pool.end();
  });

  it('creates a single conversation when several messages race to open it', async () => {
    const repository = new AssistantRepository(db);

    const ids = await Promise.all(Array.from({ length: 8 }, () => repository.upsertConversation(userId, help, START)));

    expect(new Set(ids).size).toBe(1);
    const stored = await pool.query<{ total: number }>('select count(*)::int as total from assistant_conversations');
    expect(stored.rows[0]?.total).toBe(1);
  });

  it('never counts past the daily limit under concurrent messages', async () => {
    const repository = new AssistantRepository(db);

    const counts = await Promise.all(
      Array.from({ length: 40 }, () => repository.consumeUsage(userId, '2026-11-20', 'reports', 30)),
    );

    expect(counts.filter((count) => count !== null)).toHaveLength(30);
    expect(counts.filter((count) => count === null)).toHaveLength(10);
    const stored = await pool.query<{ count: number }>('select count from assistant_usage');
    expect(stored.rows).toEqual([{ count: 30 }]);
  });

  it('runs a confirmed action once even when two instances confirm it together', async () => {
    const first = appOver();
    const second = appOver();
    const token = await createPatient({ auth: first.modules.users.service }, EMAIL);
    await request(first.app).post('/api/assistant/consent').set(as(token)).expect(204);
    first.provider.answer(calling(callTo('propose_test', { value: 'pg' })), text('Confirme.'));
    const proposed = await request(first.app)
      .post('/api/assistant/messages')
      .set(as(token))
      .send({ ...help, text: 'Teste' })
      .expect(200);
    const actionId = (proposed.body as { messages: { cards: { actionId?: string }[] }[] }).messages[1]?.cards[0]?.actionId;

    const responses = await Promise.all(
      [first, second, first, second].map(({ app }) =>
        request(app).post(`/api/assistant/actions/${actionId ?? ''}/confirm`).set(as(token)),
      ),
    );

    expect(responses.filter((response) => response.status === 200)).toHaveLength(1);
    expect(responses.filter((response) => response.status === 409)).toHaveLength(3);
    expect(first.actions.executed.length + second.actions.executed.length).toBe(1);
    const stored = await pool.query<{ status: string }>('select status from assistant_pending_actions');
    expect(stored.rows).toEqual([{ status: 'confirmed' }]);
  });

  it('enforces the assistant checks in the database', async () => {
    const conversation = await pool.query<{ id: string }>(
      `insert into assistant_conversations (user_id, mode, role) values ($1, 'help', 'patient') returning id`,
      [userId],
    );
    const conversationId = conversation.rows[0]?.id ?? '';
    const message = (columns: string, values: string) =>
      pool.query(`insert into assistant_messages (conversation_id, author, ${columns}) values ($1, 'model', ${values})`, [
        conversationId,
      ]);
    const action = (columns: string, values: string) =>
      pool.query(
        `insert into assistant_pending_actions (conversation_id, user_id, role, tool, args, expires_at, ${columns})
         values ($1, $2, 'patient', 'test_action', '{}', now() + interval '15 minutes', ${values})`,
        [conversationId, userId],
      );

    await expect(
      pool.query(`insert into assistant_conversations (user_id, mode, role) values ($1, 'reports', 'patient')`, [userId]),
    ).rejects.toMatchObject({ constraint: 'assistant_conversations_reports_check' });
    await expect(message('parts, text', `'{}'::jsonb, 'Oi'`)).rejects.toMatchObject({
      constraint: 'assistant_messages_parts_check',
    });
    await expect(
      message('parts, text', `(select jsonb_agg(md5(i::text)) from generate_series(1, 4000) i), 'Oi'`),
    ).rejects.toMatchObject({ constraint: 'assistant_messages_parts_check' });
    await expect(message('parts, cards, text', `'[]', '{}', 'Oi'`)).rejects.toMatchObject({
      constraint: 'assistant_messages_cards_check',
    });
    await expect(message('parts, text', `'[]', null`)).rejects.toMatchObject({
      constraint: 'assistant_messages_visible_text_check',
    });
    await expect(message('parts, text, hidden', `'[]', null, true`)).resolves.toBeDefined();
    await expect(message('parts, text', `'[]', repeat('x', 8001)`)).rejects.toMatchObject({
      constraint: 'assistant_messages_text_check',
    });
    await expect(action('status', `'confirmed'`)).rejects.toMatchObject({
      constraint: 'assistant_pending_actions_resolution_check',
    });
    await expect(action('status, resolved_at', `'pending', now()`)).rejects.toMatchObject({
      constraint: 'assistant_pending_actions_resolution_check',
    });
    await expect(action('created_at', `now() + interval '1 hour'`)).rejects.toMatchObject({
      constraint: 'assistant_pending_actions_expiry_check',
    });
    await expect(action('result, status, resolved_at', `'[]', 'failed', now()`)).rejects.toMatchObject({
      constraint: 'assistant_pending_actions_result_check',
    });
    await expect(
      pool.query(`insert into assistant_usage (user_id, day, mode, count) values ($1, current_date, 'help', -1)`, [userId]),
    ).rejects.toMatchObject({ constraint: 'assistant_usage_count_check' });
    await expect(
      pool.query(`insert into assistant_consents (user_id, version) values ($1, 0)`, [userId]),
    ).rejects.toMatchObject({ constraint: 'assistant_consents_version_check' });
  });
});
