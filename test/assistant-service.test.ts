import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '@/database/pg-client.js';
import { assistantConversations } from '@/database/schema/assistant.js';
import { users } from '@/database/schema/users.js';
import type { AssistantService } from '@/modules/assistant/assistant.service.js';
import { ScriptedProvider } from './support/assistant.js';
import { buildTestApp } from './support/build-test-app.js';
import { createTestDb } from './support/create-test-db.js';
import { fixedClock } from './support/fixed-clock.js';
import { createPatient, START } from './support/users.js';

let db: Database;
let service: AssistantService;
let userId: string;

const area = { mode: 'help', role: 'patient' } as const;

beforeAll(async () => {
  db = await createTestDb();
  const clock = fixedClock(START);
  const { modules } = buildTestApp({}, { db, clock, assistant: { enabled: true, provider: new ScriptedProvider() } });
  service = modules.assistant.service;
  await createPatient({ auth: modules.users.service }, 'helpers.assistente@email.com');
  const [row] = await db.select({ id: users.id }).from(users).where(eq(users.email, 'helpers.assistente@email.com'));
  userId = row?.id ?? '';
}, 60_000);

describe('assistant service helpers', () => {
  it('runs work under the conversation lock and refuses concurrent work', async () => {
    const result = await service.withConversation(userId, area, START, async (conversationId) => {
      await expect(service.withConversationLock(conversationId, () => Promise.resolve('again'))).rejects.toMatchObject({
        code: 'ASSISTANT_BUSY',
      });
      return conversationId;
    });

    const [stored] = await db
      .select({ id: assistantConversations.id })
      .from(assistantConversations)
      .where(eq(assistantConversations.userId, userId));
    expect(result).toBe(stored?.id);
    await expect(service.withConversationLock(result, () => Promise.resolve('free'))).resolves.toBe('free');
  });

  it('charges usage and refunds it when the work fails', async () => {
    await expect(service.withUsage(userId, 'help', START, () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    expect((await service.state(userId, area)).usage.used).toBe(0);

    const usage = await service.withUsage(userId, 'help', START, (current) => Promise.resolve(current));
    expect(usage).toEqual({ used: 1, limit: 50 });
    await service.refundUsage(userId, 'help', START);
    expect((await service.state(userId, area)).usage.used).toBe(0);
  });

  it('keeps the usage once the model has been called even if the work fails afterwards', async () => {
    const failing = service.withUsage(userId, 'help', START, (_usage, spend) => {
      spend();
      return Promise.reject(new Error('conversation gone'));
    });

    await expect(failing).rejects.toThrow('conversation gone');
    expect((await service.state(userId, area)).usage.used).toBe(1);
    await service.refundUsage(userId, 'help', START);
    expect((await service.state(userId, area)).usage.used).toBe(0);
  });

  it('maps stored messages to views', async () => {
    const views = await service.toViews(
      [
        {
          id: '0190a5d2-7c1e-7b3a-9f4d-2e8b6c1a5f30',
          author: 'model',
          parts: [{ text: 'oculto' }],
          text: null,
          hidden: false,
          cards: [{ type: 'result', tone: 'info', title: 'Ok' }],
          suggestions: ['Sim'],
          createdAt: START,
        },
      ],
      START,
    );

    expect(views).toEqual([
      {
        id: '0190a5d2-7c1e-7b3a-9f4d-2e8b6c1a5f30',
        author: 'model',
        text: '',
        cards: [{ type: 'result', tone: 'info', title: 'Ok' }],
        suggestions: ['Sim'],
        createdAt: START.toISOString(),
      },
    ]);
  });
});
