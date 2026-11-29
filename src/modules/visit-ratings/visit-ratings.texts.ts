import type { FreeTextTranslator } from '../content-translations/content-translations.free-text.js';
import type { RatingComment } from './visit-ratings.repository.js';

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
