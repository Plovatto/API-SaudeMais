import { sql } from 'drizzle-orm';
import { check, foreignKey, index, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';
import { bookings } from './bookings.js';
import { timestamptz, uuidv7Id } from './columns.js';

export const attendanceTokens = pgTable(
  'attendance_tokens',
  {
    id: uuidv7Id(),
    bookingId: uuid('booking_id').notNull(),
    tokenHash: text('token_hash').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    expiresAt: timestamptz('expires_at').notNull(),
    usedAt: timestamptz('used_at'),
  },
  (table) => [
    unique('attendance_tokens_token_hash_key').on(table.tokenHash),
    foreignKey({
      name: 'attendance_tokens_booking_id_fkey',
      columns: [table.bookingId],
      foreignColumns: [bookings.id],
    }).onDelete('cascade'),
    index('attendance_tokens_booking_id_created_at_idx').on(table.bookingId, table.createdAt),
    index('attendance_tokens_expires_at_idx').on(table.expiresAt),
    check('attendance_tokens_token_hash_check', sql`token_hash ~ '^[0-9a-f]{64}$'`),
    check('attendance_tokens_period_check', sql`expires_at > created_at`),
    check('attendance_tokens_used_check', sql`used_at is null or used_at >= created_at`),
  ],
);
