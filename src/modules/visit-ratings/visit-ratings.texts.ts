import { translateBookingTexts, type TranslatableBooking, type Untranslated } from '../bookings/bookings.texts.js';
import type { FreeTextTranslator } from '../content-translations/content-translations.free-text.js';
import type { VisitRating } from './visit-ratings.model.js';
import type { RatingComment } from './visit-ratings.repository.js';

export type Rated<T> = Untranslated<T> & { comment: RatingComment };

export function translateRatingComments(
  freeText: FreeTextTranslator,
  comments: readonly (RatingComment & { names?: readonly (string | null | undefined)[] })[],
): Promise<(string | null)[]> {
  return freeText.translate(
    comments.map(({ id, comment, locale, names }) => ({
      entity: 'visit_rating',
      id,
      field: 'comment',
      text: comment,
      sourceLocale: locale,
      protectedTerms: names,
    })),
  );
}

export async function translateRatedBookings<T extends TranslatableBooking & { rating: VisitRating | null }>(
  freeText: FreeTextTranslator,
  rows: readonly Rated<T>[],
): Promise<T[]> {
  const [items, comments] = await Promise.all([
    translateBookingTexts(freeText, rows),
    translateRatingComments(
      freeText,
      rows.map(({ comment, names }) => ({ ...comment, names })),
    ),
  ]);
  return items.map((item, index) =>
    item.rating ? { ...item, rating: { ...item.rating, comment: comments[index] ?? null } } : item,
  );
}
