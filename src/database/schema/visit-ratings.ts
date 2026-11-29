import { sql } from 'drizzle-orm';
import { check, foreignKey, index, pgTable, smallint, text, uuid } from 'drizzle-orm/pg-core';
import { bookings } from './bookings.js';
import { quotedList, timestamptz } from './columns.js';
import { detectedLocaleColumn, sourceLocaleCheck } from './locales.js';

export const visitRatingTags = ['punctuality', 'attention', 'clarity', 'facility', 'booking_ease'] as const;
export type VisitRatingTag = (typeof visitRatingTags)[number];

export const MIN_RATING_SCORE = 1;
export const MAX_RATING_SCORE = 5;
export const MAX_RATING_COMMENT = 500;

export const visitRatings = pgTable(
  'visit_ratings',
  {
    bookingId: uuid('booking_id').primaryKey(),
    score: smallint('score').notNull(),
    tags: text('tags', { enum: visitRatingTags }).array().notNull().default(sql`'{}'`),
    comment: text('comment'),
    commentSourceLocale: detectedLocaleColumn('comment_source_locale'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'visit_ratings_booking_id_fkey',
      columns: [table.bookingId],
      foreignColumns: [bookings.id],
    }).onDelete('cascade'),
    index('visit_ratings_comment_created_at_idx')
      .on(table.createdAt.desc())
      .where(sql`comment is not null`),
    check('visit_ratings_score_check', sql.raw(`score between ${MIN_RATING_SCORE} and ${MAX_RATING_SCORE}`)),
    check(
      'visit_ratings_tags_check',
      sql.raw(
        `tags <@ array[${quotedList(visitRatingTags)}]::text[] and coalesce(array_ndims(tags), 1) = 1`,
      ),
    ),
    check(
      'visit_ratings_comment_check',
      sql.raw(`char_length(comment) <= ${MAX_RATING_COMMENT} and comment ~ '\\S'`),
    ),
    sourceLocaleCheck('visit_ratings', 'comment_source_locale'),
    check('visit_ratings_source_locales_check', sql`comment is not null or comment_source_locale is null`),
  ],
);
