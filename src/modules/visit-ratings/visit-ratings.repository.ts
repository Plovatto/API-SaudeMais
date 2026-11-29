import { and, eq, isNull, sql, type SQL } from 'drizzle-orm';
import type { Database } from '../../database/pg-client.js';
import { bookingEvents, bookings, type BookingStatus } from '../../database/schema/bookings.js';
import { visitRatings, type VisitRatingTag } from '../../database/schema/visit-ratings.js';
import type { Locale } from '../../lib/locale.js';
import { DAY } from '../../lib/time.js';
import type { ratingConflicts } from './visit-ratings.messages.js';
import { RATING_WINDOW_DAYS, type VisitRating } from './visit-ratings.model.js';

export interface NewRating {
  score: number;
  tags: VisitRatingTag[];
  comment: string | null;
  commentSourceLocale: Locale | null;
}

interface RatingRow {
  score: number;
  tags: VisitRatingTag[];
  comment: string | null;
  commentLocale: Locale | null;
  createdAt: Date;
}

export interface RatedRow {
  status: BookingStatus;
  completedAt: Date;
  rating: RatingRow | null;
}

export interface RatingComment {
  id: string;
  comment: string | null;
  locale: Locale | null;
}

export const completedAt = sql<Date>`coalesce((select min(${bookingEvents.createdAt}) from ${bookingEvents} where ${bookingEvents.bookingId} = ${bookings.id} and ${bookingEvents.toStatus} = 'completed'), ${bookings.endsAt})`.mapWith(
  bookings.endsAt,
);

export const ratingColumns = {
  score: visitRatings.score,
  tags: visitRatings.tags,
  comment: visitRatings.comment,
  commentLocale: visitRatings.commentSourceLocale,
  createdAt: visitRatings.createdAt,
};

export const ratedColumns = { completedAt, rating: ratingColumns };

export const windowStartOf = (now: Date) => new Date(now.getTime() - RATING_WINDOW_DAYS * DAY);

export const isRatable = (now: Date): SQL =>
  sql`${and(eq(bookings.status, 'completed'), isNull(visitRatings.bookingId))} and ${completedAt} > ${windowStartOf(now)}`;

export function ratingStateOf({ status, completedAt: completed, rating }: RatedRow, now: Date) {
  const rateUntil = new Date(completed.getTime() + RATING_WINDOW_DAYS * DAY);
  const canRate = status === 'completed' && rating === null && now < rateUntil;
  const view: VisitRating | null = rating && {
    score: rating.score,
    tags: rating.tags,
    comment: rating.comment,
    createdAt: rating.createdAt.toISOString(),
  };
  return {
    state: { rating: view, canRate, rateUntil: canRate ? rateUntil.toISOString() : null },
    comment: { comment: rating?.comment ?? null, locale: rating?.commentLocale ?? null },
  };
}

export function splitRating<T extends RatedRow & { id: string }>(row: T, now: Date) {
  const { completedAt: _completedAt, rating: _rating, ...rest } = row;
  const { state, comment } = ratingStateOf(row, now);
  return { rest, state, comment: { id: row.id, ...comment } };
}

export const notRated = { rating: null, canRate: false, rateUntil: null };

export type RateFailure = 'not_found' | keyof typeof ratingConflicts;

export class VisitRatingsRepository {
  constructor(private readonly db: Database) {}

  async rate(patientId: string, bookingId: string, rating: NewRating, now: Date): Promise<RateFailure | null> {
    const own = and(eq(bookings.id, bookingId), eq(bookings.patientId, patientId));
    const inserted = await this.db
      .insert(visitRatings)
      .select(
        this.db
          .select({
            bookingId: bookings.id,
            score: sql`${rating.score}::smallint`.as('score'),
            tags: sql`${`{${rating.tags.join(',')}}`}::text[]`.as('tags'),
            comment: sql`${rating.comment}::text`.as('comment'),
            commentSourceLocale: sql`${rating.commentSourceLocale}::text`.as('comment_source_locale'),
            createdAt: sql`${now}::timestamptz`.as('created_at'),
          })
          .from(bookings)
          .leftJoin(visitRatings, eq(visitRatings.bookingId, bookings.id))
          .where(and(own, isRatable(now))),
      )
      .onConflictDoNothing()
      .returning({ bookingId: visitRatings.bookingId });
    if (inserted.length > 0) return null;
    const [row] = await this.db
      .select({ status: bookings.status, ...ratedColumns })
      .from(bookings)
      .leftJoin(visitRatings, eq(visitRatings.bookingId, bookings.id))
      .where(own);
    if (!row) return 'not_found';
    if (row.rating) return 'alreadyRated';
    return row.status === 'completed' ? 'windowClosed' : 'notCompleted';
  }
}
