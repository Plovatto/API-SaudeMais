import { and, asc, eq } from 'drizzle-orm';
import { assistantConsents, assistantConversations, assistantMessages } from '../../database/schema/assistant.js';
import type { DataExportSection } from '../../lib/data-export.js';

export const assistantDataExport: DataExportSection = {
  key: 'assistant',
  collect: async (tx, { userId }) => {
    const conversations = await tx
      .select({
        id: assistantConversations.id,
        mode: assistantConversations.mode,
        role: assistantConversations.role,
        createdAt: assistantConversations.createdAt,
        updatedAt: assistantConversations.updatedAt,
      })
      .from(assistantConversations)
      .where(eq(assistantConversations.userId, userId))
      .orderBy(asc(assistantConversations.createdAt), asc(assistantConversations.id));
    const messages = await tx
      .select({
        conversationId: assistantMessages.conversationId,
        author: assistantMessages.author,
        text: assistantMessages.text,
        cards: assistantMessages.cards,
        createdAt: assistantMessages.createdAt,
      })
      .from(assistantMessages)
      .innerJoin(assistantConversations, eq(assistantConversations.id, assistantMessages.conversationId))
      .where(and(eq(assistantConversations.userId, userId), eq(assistantMessages.hidden, false)))
      .orderBy(asc(assistantMessages.createdAt), asc(assistantMessages.id));
    const consents = await tx
      .select({ version: assistantConsents.version, acceptedAt: assistantConsents.acceptedAt })
      .from(assistantConsents)
      .where(eq(assistantConsents.userId, userId))
      .orderBy(asc(assistantConsents.acceptedAt));
    return {
      conversations: conversations.map(({ id, ...conversation }) => ({
        ...conversation,
        messages: messages
          .filter((message) => message.conversationId === id)
          .map(({ conversationId: _conversationId, ...message }) => message),
      })),
      consents,
    };
  },
};
