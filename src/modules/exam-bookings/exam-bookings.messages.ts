import type { FieldConflict } from '../../lib/app-error.js';
import type { Message } from '../../lib/messages.js';

export const examBookingNotFound: Message = { pt: 'Exame não encontrado.', en: 'Exam not found.' };

export const examOfferNotFound: Message = {
  pt: 'Este exame não está disponível nesta unidade.',
  en: 'This exam is not available at this unit.',
};

export const examConflicts = {
  noCapacity: {
    code: 'NO_CAPACITY',
    field: 'startsAt',
    message: {
      pt: 'Não há mais lugares neste horário. Escolha outra vaga.',
      en: 'There are no more places at this time. Choose another slot.',
    },
  },
  invalidState: {
    code: 'INVALID_STATE',
    field: '_root',
    message: {
      pt: 'Este exame mudou ou não pode mais ser cancelado. Atualize a página.',
      en: 'This exam has changed or can no longer be canceled. Refresh the page.',
    },
  },
  notReschedulable: {
    code: 'INVALID_STATE',
    field: '_root',
    message: {
      pt: 'Este exame mudou ou não pode mais ser reagendado. Atualize a página.',
      en: 'This exam has changed or can no longer be rescheduled. Refresh the page.',
    },
  },
} satisfies Record<string, FieldConflict>;

export const outsideExamAvailability: FieldConflict = {
  code: 'OUTSIDE_AVAILABILITY',
  field: 'startsAt',
  message: {
    pt: 'Este horário não é uma vaga do exame. Escolha uma vaga da lista.',
    en: 'This time is not one of the exam’s slots. Choose a slot from the list.',
  },
};
