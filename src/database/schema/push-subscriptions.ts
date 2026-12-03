import { sql } from 'drizzle-orm';
import { check, foreignKey, index, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';
import { timestamptz, uuidv7Id } from './columns.js';
import { sessions } from './sessions.js';
import { users } from './users.js';

export const PUSH_ENDPOINT_MAX_LENGTH = 2048;

export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: uuidv7Id(),
    userId: uuid('user_id').notNull(),
    sessionId: uuid('session_id').notNull(),
    endpoint: text('endpoint').notNull(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (table) => [
    foreignKey({ name: 'push_subscriptions_user_id_fkey', columns: [table.userId], foreignColumns: [users.id] }).onDelete(
      'cascade',
    ),
    foreignKey({ name: 'push_subscriptions_session_id_fkey', columns: [table.sessionId], foreignColumns: [sessions.id] }).onDelete(
      'cascade',
    ),
    unique('push_subscriptions_endpoint_key').on(table.endpoint),
    index('push_subscriptions_user_created_at_idx').on(table.userId, table.createdAt.desc()),
    index('push_subscriptions_session_id_idx').on(table.sessionId),
    check(
      'push_subscriptions_endpoint_check',
      sql.raw(`endpoint like 'https://%' and char_length(endpoint) <= ${PUSH_ENDPOINT_MAX_LENGTH}`),
    ),
    check('push_subscriptions_keys_check', sql`char_length(p256dh) between 1 and 256 and char_length(auth) between 1 and 256`),
  ],
);
