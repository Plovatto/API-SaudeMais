import '../../docs/zod-extend.js';
import { z } from 'zod';
import {
  MAX_RATING_COMMENT,
  MAX_RATING_SCORE,
  MIN_RATING_SCORE,
  visitRatingTags,
} from '../../database/schema/visit-ratings.js';
import { nullableRef } from '../../docs/common-schemas.js';
import { registry } from '../../docs/registry.js';
import { localized } from '../../lib/messages.js';
import { boundedText } from '../../lib/text.js';
import { translatedOnRead } from '../content-translations/content-translations.model.js';

export const RATING_WINDOW_DAYS = 30;
export const MAX_PENDING_RATINGS = 3;

const SCORE_RANGE = localized({
  pt: `Escolha de ${MIN_RATING_SCORE} a ${MAX_RATING_SCORE} estrelas.`,
  en: `Choose from ${MIN_RATING_SCORE} to ${MAX_RATING_SCORE} stars.`,
});

const TAGS_ONCE = localized({ pt: 'Escolha cada etiqueta uma vez.', en: 'Choose each tag once.' });

const score = z
  .int(SCORE_RANGE)
  .min(MIN_RATING_SCORE, SCORE_RANGE)
  .max(MAX_RATING_SCORE, SCORE_RANGE)
  .openapi({ description: `Score from ${MIN_RATING_SCORE} to ${MAX_RATING_SCORE} stars.`, example: 5 });

const tagDescription =
  'Tags for what stood out: punctuality (`punctuality`), attention (`attention`), clarity of explanations (`clarity`), unit facilities (`facility`) and ease of booking (`booking_ease`).';

const tag = z.enum(visitRatingTags, localized({ pt: 'Escolha uma etiqueta válida.', en: 'Choose a valid tag.' }));

export const rateVisitSchema = registry.register(
  'RateVisitRequest',
  z.strictObject({
    score,
    tags: z
      .array(tag)
      .max(visitRatingTags.length, TAGS_ONCE)
      .refine(
        (tags) => new Set(tags).size === tags.length,
        TAGS_ONCE,
      )
      .default([])
      .openapi({ description: `${tagDescription} Each at most once.`, example: ['punctuality', 'clarity'] }),
    comment: boundedText({ pt: 'O comentário', en: 'The comment' }, 0, MAX_RATING_COMMENT, { multiline: true })
      .optional()
      .openapi({
        description: 'Optional free-text comment. Leading and trailing spaces are removed; empty counts as no comment.',
        example: 'I was very well taken care of.',
      }),
  }),
);

export const visitRatingSchema = registry.register(
  'VisitRating',
  z.object({
    score,
    tags: z.array(z.enum(visitRatingTags)).openapi({ description: tagDescription, example: ['punctuality'] }),
    comment: z
      .string()
      .nullable()
      .openapi({ description: `Comment from the patient; null without a comment.${translatedOnRead}`, example: null }),
    createdAt: z.iso.datetime().openapi({ description: 'When the rating was submitted.', example: '2026-11-24T12:00:00.000Z' }),
  }),
);

export const ratingStateShape = {
  rating: nullableRef(visitRatingSchema).openapi({
    description: 'Rating the patient gave to this booking; null until rated and always null for anyone who is not the patient.',
  }),
  canRate: z.boolean().openapi({
    description: `Whether the patient can still rate: completed booking, not yet rated and within ${RATING_WINDOW_DAYS} days of completion. Always false for anyone who is not the patient.`,
    example: false,
  }),
  rateUntil: z.iso.datetime().nullable().openapi({
    description: `Until when the rating is possible (${RATING_WINDOW_DAYS} days after completion); null when \`canRate\` is false.`,
    example: null,
  }),
};

export type RateVisitInput = z.infer<typeof rateVisitSchema>;
export type VisitRating = z.infer<typeof visitRatingSchema>;
