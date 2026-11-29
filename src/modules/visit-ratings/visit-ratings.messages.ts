import type { FieldConflict } from '../../lib/app-error.js';
import type { Message } from '../../lib/messages.js';
import { RATING_WINDOW_DAYS } from './visit-ratings.model.js';

export const ratedBookingNotFound: Message = {
  pt: 'Agendamento não encontrado.',
  en: 'Booking not found.',
};

export const ratingConflicts = {
  alreadyRated: {
    code: 'ALREADY_RATED',
    field: 'score',
    message: {
      pt: 'Você já avaliou este atendimento.',
      en: 'You have already rated this visit.',
    },
  },
  notCompleted: {
    code: 'NOT_COMPLETED',
    field: 'score',
    message: {
      pt: 'Só dá para avaliar um atendimento concluído.',
      en: 'You can only rate a completed visit.',
    },
  },
  windowClosed: {
    code: 'RATING_WINDOW_CLOSED',
    field: 'score',
    message: {
      pt: `O prazo para avaliar terminou: são ${RATING_WINDOW_DAYS} dias depois do atendimento.`,
      en: `The time to rate has ended: it is ${RATING_WINDOW_DAYS} days after the visit.`,
    },
  },
} satisfies Record<string, FieldConflict>;
