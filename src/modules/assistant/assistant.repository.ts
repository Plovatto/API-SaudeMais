import { and, desc, eq, gt, inArray, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../../database/pg-client.js';
import {
  assistantConsents,
  assistantConversations,
  assistantMessages,
  assistantPendingActions,
  assistantUsage,
  type AssistantActionStatus,
  type AssistantAuthor,
  type AssistantMode,
} from '../../database/schema/assistant.js';
import type { Role } from '../../database/schema/users.js';
import type { AiPart } from '../../lib/ai/provider.js';
import { violatedConstraint } from '../../lib/pg-errors.js';
import type { AssistantCard } from './assistant.cards.js';
import { ACTION_TTL, type AssistantArea } from './assistant.model.js';

export interface NewMessage {
  author: AssistantAuthor;
  parts: AiPart[];
  text: string | null;
  hidden: boolean;
  cards?: AssistantCard[];
  suggestions?: string[];
}

export interface StoredMessage {
  id: string;
  author: AssistantAuthor;
  parts: AiPart[];
  text: string | null;
  hidden: boolean;
  cards: AssistantCard[];
  suggestions: string[];
  createdAt: Date;
}

export interface NewAction {
  userId: string;
  role: Role;
  tool: string;
  args: Record<string, unknown>;
}

export interface ActionChange {
  id: string;
  status: AssistantActionStatus;
  result?: Record<string, unknown>;
}

export const messageColumns = {
  id: assistantMessages.id,
  author: assistantMessages.author,
  parts: assistantMessages.parts,
  text: assistantMessages.text,
  hidden: assistantMessages.hidden,
  cards: assistantMessages.cards,
  suggestions: assistantMessages.suggestions,
  createdAt: assistantMessages.createdAt,
};

const actionColumns = {
  id: assistantPendingActions.id,
  conversationId: assistantPendingActions.conversationId,
  role: assistantPendingActions.role,
  tool: assistantPendingActions.tool,
  args: assistantPendingActions.args,
  status: assistantPendingActions.status,
  result: assistantPendingActions.result,
  expiresAt: assistantPendingActions.expiresAt,
};

export type StoredAction = Pick<typeof assistantPendingActions.$inferSelect, keyof typeof actionColumns>;

const asStored = (row: Omit<StoredMessage, 'cards'> & { cards: unknown[] }): StoredMessage => ({
  ...row,
  cards: row.cards as AssistantCard[],
});

const areaOf = (userId: string, { mode, role }: AssistantArea) =>
  and(
    eq(assistantConversations.userId, userId),
    eq(assistantConversations.mode, mode),
    eq(assistantConversations.role, role),
  );

const usageKey = (userId: string, day: string, mode: AssistantMode) =>
  and(eq(assistantUsage.userId, userId), eq(assistantUsage.day, day), eq(assistantUsage.mode, mode));

const CONVERSATION_FOREIGN_KEYS = new Set([
  'assistant_messages_conversation_id_fkey',
  'assistant_pending_actions_conversation_id_fkey',
]);

export class AssistantRepository {
  constructor(private readonly db: Database) {}

  async upsertConversation(userId: string, { mode, role }: AssistantArea, now: Date): Promise<string> {
    const [row] = await this.db
      .insert(assistantConversations)
      .values({ userId, mode, role, createdAt: now, updatedAt: now })
      .onConflictDoUpdate({
        target: [assistantConversations.userId, assistantConversations.mode, assistantConversations.role],
        set: { updatedAt: now },
      })
      .returning({ id: assistantConversations.id });
    if (!row) throw new Error('Conversation upsert returned no row');
    return row.id;
  }

  async findConversation(userId: string, area: AssistantArea): Promise<string | undefined> {
    const [row] = await this.db
      .select({ id: assistantConversations.id })
      .from(assistantConversations)
      .where(areaOf(userId, area));
    return row?.id;
  }

  async deleteConversation(userId: string, area: AssistantArea): Promise<void> {
    await this.db.delete(assistantConversations).where(areaOf(userId, area));
  }

  async recentMessages(conversationId: string, limit: number, visibleOnly: boolean): Promise<StoredMessage[]> {
    const rows = await this.db
      .select(messageColumns)
      .from(assistantMessages)
      .where(
        and(
          eq(assistantMessages.conversationId, conversationId),
          visibleOnly ? eq(assistantMessages.hidden, false) : undefined,
        ),
      )
      .orderBy(desc(assistantMessages.createdAt), desc(assistantMessages.id))
      .limit(limit);
    return rows.reverse().map(asStored);
  }

  async hasConsent(userId: string, version: number): Promise<boolean> {
    const [row] = await this.db
      .select({ version: assistantConsents.version })
      .from(assistantConsents)
      .where(and(eq(assistantConsents.userId, userId), eq(assistantConsents.version, version)));
    return row !== undefined;
  }

  async acceptConsent(userId: string, version: number, now: Date): Promise<void> {
    await this.db.insert(assistantConsents).values({ userId, version, acceptedAt: now }).onConflictDoNothing();
  }

  async usedOn(userId: string, day: string, mode: AssistantMode): Promise<number> {
    const [row] = await this.db
      .select({ count: assistantUsage.count })
      .from(assistantUsage)
      .where(usageKey(userId, day, mode));
    return row?.count ?? 0;
  }

  async consumeUsage(userId: string, day: string, mode: AssistantMode, limit: number): Promise<number | null> {
    const [row] = await this.db
      .insert(assistantUsage)
      .values({ userId, day, mode, count: 1 })
      .onConflictDoUpdate({
        target: [assistantUsage.userId, assistantUsage.day, assistantUsage.mode],
        set: { count: sql`${assistantUsage.count} + 1` },
        setWhere: sql`${assistantUsage.count} < ${limit}`,
      })
      .returning({ count: assistantUsage.count });
    return row?.count ?? null;
  }

  async refundUsage(userId: string, day: string, mode: AssistantMode): Promise<void> {
    await this.db
      .update(assistantUsage)
      .set({ count: sql`greatest(${assistantUsage.count} - 1, 0)` })
      .where(usageKey(userId, day, mode));
  }

  saveTurn(
    conversationId: string,
    actions: NewAction[],
    compose: (actionIds: string[]) => NewMessage[],
    now: Date,
  ): Promise<StoredMessage[] | null> {
    return this.onConversation(conversationId, async (tx) => {
      const ids = await this.newIds(tx, actions.length);
      const saved = await this.insertMessages(tx, conversationId, compose(ids), now);
      const carrier = saved.at(-1);
      if (actions.length > 0 && carrier) {
        await tx.insert(assistantPendingActions).values(
          actions.map((action, index) => {
            const id = ids[index];
            if (!id) throw new Error('Missing pending action id');
            return {
              ...action,
              id,
              conversationId,
              messageId: carrier.id,
              createdAt: now,
              expiresAt: new Date(now.getTime() + ACTION_TTL),
            };
          }),
        );
      }
      return saved;
    });
  }

  async findAction(id: string, userId: string): Promise<StoredAction | undefined> {
    const [row] = await this.db
      .select(actionColumns)
      .from(assistantPendingActions)
      .where(and(eq(assistantPendingActions.id, id), eq(assistantPendingActions.userId, userId)));
    return row;
  }

  async claimAction(
    id: string,
    userId: string,
    status: 'confirmed' | 'cancelled',
    now: Date,
  ): Promise<StoredAction | undefined> {
    const [row] = await this.db
      .update(assistantPendingActions)
      .set({ status, resolvedAt: now })
      .where(
        and(
          eq(assistantPendingActions.id, id),
          eq(assistantPendingActions.userId, userId),
          eq(assistantPendingActions.status, 'pending'),
          gt(assistantPendingActions.expiresAt, now),
        ),
      )
      .returning(actionColumns);
    return row;
  }

  resolveAction(
    conversationId: string,
    { id, status, result }: ActionChange,
    message: NewMessage,
    now: Date,
  ): Promise<StoredMessage | null> {
    return this.onConversation(conversationId, async (tx) => {
      await tx
        .update(assistantPendingActions)
        .set({ status, resolvedAt: sql`coalesce(${assistantPendingActions.resolvedAt}, ${now})`, ...(result && { result }) })
        .where(eq(assistantPendingActions.id, id));
      const [saved] = await this.insertMessages(tx, conversationId, [message], now);
      return saved ?? null;
    });
  }

  async actionStates(ids: string[], now: Date): Promise<Map<string, AssistantActionStatus>> {
    if (ids.length === 0) return new Map();
    const rows = await this.db
      .select({
        id: assistantPendingActions.id,
        status: assistantPendingActions.status,
        expiresAt: assistantPendingActions.expiresAt,
      })
      .from(assistantPendingActions)
      .where(inArray(assistantPendingActions.id, ids));
    return new Map(
      rows.map(({ id, status, expiresAt }) => [id, status === 'pending' && expiresAt <= now ? 'expired' : status]),
    );
  }

  private async onConversation<T>(conversationId: string, work: (tx: Transaction) => Promise<T>): Promise<T | null> {
    try {
      return await this.db.transaction(async (tx) => {
        const [conversation] = await tx
          .select({ id: assistantConversations.id })
          .from(assistantConversations)
          .where(eq(assistantConversations.id, conversationId))
          .for('share');
        return conversation ? work(tx) : null;
      });
    } catch (error) {
      if (CONVERSATION_FOREIGN_KEYS.has(violatedConstraint(error) ?? '')) return null;
      throw error;
    }
  }

  private async newIds(tx: Transaction, count: number): Promise<string[]> {
    if (count === 0) return [];
    const { rows } = (await tx.execute<{ id: string }>(
      sql`select uuidv7() as id from generate_series(1, ${count}) order by 1`,
    )) as { rows: { id: string }[] };
    return rows.map(({ id }) => id);
  }

  private async insertMessages(
    tx: Transaction,
    conversationId: string,
    messages: NewMessage[],
    now: Date,
  ): Promise<StoredMessage[]> {
    const rows = await tx
      .insert(assistantMessages)
      .values(messages.map((message) => ({ ...message, conversationId, createdAt: now })))
      .returning(messageColumns);
    return rows.sort((a, b) => (a.id < b.id ? -1 : 1)).map(asStored);
  }
}
