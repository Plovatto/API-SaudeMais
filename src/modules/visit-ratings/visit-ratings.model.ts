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
  .openapi({ description: `Nota de ${MIN_RATING_SCORE} a ${MAX_RATING_SCORE} estrelas.`, example: 5 });

const tagDescription =
  'Etiquetas do que se destacou: pontualidade (`punctuality`), atenção (`attention`), clareza nas explicações (`clarity`), estrutura da unidade (`facility`) e facilidade para agendar (`booking_ease`).';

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
      .openapi({ description: `${tagDescription} Cada uma no máximo uma vez.`, example: ['punctuality', 'clarity'] }),
    comment: boundedText({ pt: 'O comentário', en: 'The comment' }, 0, MAX_RATING_COMMENT, { multiline: true })
      .optional()
      .openapi({
        description: 'Comentário livre e opcional. Espaços nas pontas são removidos; vazio vale como sem comentário.',
        example: 'Fui muito bem atendida.',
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
      .openapi({ description: `Comentário do paciente; nulo sem comentário.${translatedOnRead}`, example: null }),
    createdAt: z.iso.datetime().openapi({ description: 'Quando a avaliação foi enviada.', example: '2026-11-24T12:00:00.000Z' }),
  }),
);

export const ratingStateShape = {
  rating: nullableRef(visitRatingSchema).openapi({
    description: 'Avaliação que o paciente deu a este agendamento; nula enquanto não avaliou e sempre nula para quem não é o paciente.',
  }),
  canRate: z.boolean().openapi({
    description: `Se o paciente ainda pode avaliar: agendamento concluído, sem avaliação e há até ${RATING_WINDOW_DAYS} dias da conclusão. Sempre falso para quem não é o paciente.`,
    example: false,
  }),
  rateUntil: z.iso.datetime().nullable().openapi({
    description: `Até quando dá para avaliar (${RATING_WINDOW_DAYS} dias depois da conclusão); nulo quando \`canRate\` é falso.`,
    example: null,
  }),
};

export type RateVisitInput = z.infer<typeof rateVisitSchema>;
export type VisitRating = z.infer<typeof visitRatingSchema>;
