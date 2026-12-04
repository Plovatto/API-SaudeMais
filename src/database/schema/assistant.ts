import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import type { AiPart } from '../../lib/ai/provider.js';
import { isOneOf, timestamps, timestamptz, uuidv7Id } from './columns.js';
import { roles, users } from './users.js';

export const assistantModes = ['help', 'reports'] as const;
export type AssistantMode = (typeof assistantModes)[number];

export const assistantAuthors = ['user', 'model'] as const;
export type AssistantAuthor = (typeof assistantAuthors)[number];

export const assistantActionStatuses = ['pending', 'confirmed', 'cancelled', 'expired', 'failed'] as const;
export type AssistantActionStatus = (typeof assistantActionStatuses)[number];

export const MAX_ASSISTANT_TEXT = 8000;
export const MAX_ASSISTANT_TRANSLATION = 2 * MAX_ASSISTANT_TEXT;
export const MAX_ASSISTANT_TOOL_NAME = 64;
export const MAX_ASSISTANT_JSON_BYTES = 65536;

const jsonArray = (column: string, sized = true) =>
  sql.raw(
    `jsonb_typeof(${column}) = 'array'${sized ? ` and pg_column_size(${column}) <= ${MAX_ASSISTANT_JSON_BYTES}` : ''}`,
  );

export const assistantConversations = pgTable(
  'assistant_conversations',
  {
    id: uuidv7Id(),
    userId: uuid('user_id').notNull(),
    mode: text('mode', { enum: assistantModes }).notNull(),
    role: text('role', { enum: roles }).notNull(),
    ...timestamps(),
  },
  (table) => [
    foreignKey({
      name: 'assistant_conversations_user_id_fkey',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    unique('assistant_conversations_user_id_mode_role_key').on(table.userId, table.mode, table.role),
    index('assistant_conversations_updated_at_idx').on(table.updatedAt),
    check('assistant_conversations_mode_check', isOneOf('mode', assistantModes)),
    check('assistant_conversations_role_check', isOneOf('role', roles)),
    check('assistant_conversations_reports_check', sql`coalesce(mode <> 'reports' or role = 'admin', false)`),
  ],
);

export const assistantMessages = pgTable(
  'assistant_messages',
  {
    id: uuidv7Id(),
    conversationId: uuid('conversation_id').notNull(),
    author: text('author', { enum: assistantAuthors }).notNull(),
    parts: jsonb('parts').$type<AiPart[]>().notNull(),
    text: text('text'),
    cards: jsonb('cards').$type<unknown[]>().notNull().default([]),
    suggestions: jsonb('suggestions').$type<string[]>().notNull().default([]),
    hidden: boolean('hidden').notNull().default(false),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'assistant_messages_conversation_id_fkey',
      columns: [table.conversationId],
      foreignColumns: [assistantConversations.id],
    }).onDelete('cascade'),
    index('assistant_messages_conversation_id_created_at_idx').on(
      table.conversationId,
      table.createdAt.desc(),
      table.id.desc(),
    ),
    check('assistant_messages_author_check', isOneOf('author', assistantAuthors)),
    check('assistant_messages_parts_check', jsonArray('parts')),
    check('assistant_messages_cards_check', jsonArray('cards')),
    check('assistant_messages_suggestions_check', jsonArray('suggestions', false)),
    check('assistant_messages_text_check', sql.raw(`char_length(text) <= ${MAX_ASSISTANT_TEXT}`)),
    check('assistant_messages_visible_text_check', sql`hidden or text is not null`),
  ],
);

export const assistantPendingActions = pgTable(
  'assistant_pending_actions',
  {
    id: uuidv7Id(),
    conversationId: uuid('conversation_id').notNull(),
    messageId: uuid('message_id'),
    userId: uuid('user_id').notNull(),
    role: text('role', { enum: roles }).notNull(),
    tool: text('tool').notNull(),
    args: jsonb('args').$type<Record<string, unknown>>().notNull(),
    status: text('status', { enum: assistantActionStatuses }).notNull().default('pending'),
    result: jsonb('result').$type<Record<string, unknown>>(),
    expiresAt: timestamptz('expires_at').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    resolvedAt: timestamptz('resolved_at'),
  },
  (table) => [
    foreignKey({
      name: 'assistant_pending_actions_conversation_id_fkey',
      columns: [table.conversationId],
      foreignColumns: [assistantConversations.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'assistant_pending_actions_message_id_fkey',
      columns: [table.messageId],
      foreignColumns: [assistantMessages.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'assistant_pending_actions_user_id_fkey',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    index('assistant_pending_actions_conversation_id_idx').on(table.conversationId),
    index('assistant_pending_actions_message_id_idx').on(table.messageId),
    index('assistant_pending_actions_expires_at_idx')
      .on(table.expiresAt)
      .where(sql`status = 'pending'`),
    check('assistant_pending_actions_role_check', isOneOf('role', roles)),
    check('assistant_pending_actions_status_check', isOneOf('status', assistantActionStatuses)),
    check(
      'assistant_pending_actions_tool_check',
      sql.raw(`char_length(tool) between 1 and ${MAX_ASSISTANT_TOOL_NAME}`),
    ),
    check('assistant_pending_actions_args_check', sql`jsonb_typeof(args) = 'object'`),
    check(
      'assistant_pending_actions_result_check',
      sql.raw(
        `result is null or (jsonb_typeof(result) = 'object' and pg_column_size(result) <= ${MAX_ASSISTANT_JSON_BYTES})`,
      ),
    ),
    check(
      'assistant_pending_actions_resolution_check',
      sql`coalesce((status = 'pending') = (resolved_at is null), false)`,
    ),
    check('assistant_pending_actions_expiry_check', sql`coalesce(expires_at > created_at, false)`),
  ],
);

export const assistantUsage = pgTable(
  'assistant_usage',
  {
    userId: uuid('user_id').notNull(),
    day: date('day', { mode: 'string' }).notNull(),
    mode: text('mode', { enum: assistantModes }).notNull(),
    count: integer('count').notNull(),
  },
  (table) => [
    primaryKey({ name: 'assistant_usage_pkey', columns: [table.userId, table.day, table.mode] }),
    foreignKey({
      name: 'assistant_usage_user_id_fkey',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    index('assistant_usage_day_idx').on(table.day),
    check('assistant_usage_mode_check', isOneOf('mode', assistantModes)),
    check('assistant_usage_count_check', sql`count >= 0`),
  ],
);

export const assistantConsents = pgTable(
  'assistant_consents',
  {
    userId: uuid('user_id').notNull(),
    version: integer('version').notNull(),
    acceptedAt: timestamptz('accepted_at').notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'assistant_consents_pkey', columns: [table.userId, table.version] }),
    foreignKey({
      name: 'assistant_consents_user_id_fkey',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    check('assistant_consents_version_check', sql`version > 0`),
  ],
);
