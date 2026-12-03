import type { FieldConflict } from '../../lib/app-error.js';
import type { Message } from '../../lib/messages.js';

export const appointmentNotFound: Message = { pt: 'Consulta não encontrada.', en: 'Appointment not found.' };

export const appointmentConflicts = {
  slotTaken: {
    code: 'SLOT_TAKEN',
    field: 'startsAt',
    message: {
      pt: 'Este horário acabou de ser ocupado. Escolha outra vaga.',
      en: 'This time was just taken. Choose another slot.',
    },
  },
  invalidState: {
    code: 'INVALID_STATE',
    field: '_root',
    message: {
      pt: 'Esta consulta mudou ou não pode mais ser cancelada. Atualize a página.',
      en: 'This appointment has changed or can no longer be canceled. Refresh the page.',
    },
  },
  notReschedulable: {
    code: 'INVALID_STATE',
    field: '_root',
    message: {
      pt: 'Esta consulta mudou ou não pode mais ser reagendada. Atualize a página.',
      en: 'This appointment has changed or can no longer be rescheduled. Refresh the page.',
    },
  },
  notConfirmable: {
    code: 'INVALID_STATE',
    field: '_root',
    message: {
      pt: 'Esta consulta mudou ou não pode mais ser confirmada. Atualize a página.',
      en: 'This appointment has changed or can no longer be confirmed. Refresh the page.',
    },
  },
  notRecordable: {
    code: 'INVALID_STATE',
    field: '_root',
    message: {
      pt: 'Esta consulta mudou ou já foi registrada. Atualize a página.',
      en: 'This appointment has changed or was already recorded. Refresh the page.',
    },
  },
} satisfies Record<string, FieldConflict>;

export const appointmentRules = {
  outsideAvailability: {
    code: 'OUTSIDE_AVAILABILITY',
    field: 'startsAt',
    message: {
      pt: 'Este horário não é uma vaga do médico. Escolha uma vaga da lista.',
      en: 'This time is not one of the doctor’s slots. Choose a slot from the list.',
    },
  },
  specialtyMismatch: {
    code: 'SPECIALTY_MISMATCH',
    field: 'specialtyId',
    message: {
      pt: 'Este médico não atende a especialidade escolhida.',
      en: 'This doctor does not practice the chosen specialty.',
    },
  },
  reasonRequired: {
    code: 'REASON_REQUIRED',
    field: 'reason',
    message: { pt: 'Informe o motivo do cancelamento.', en: 'Enter the reason for the cancellation.' },
  },
  selfBooking: {
    code: 'SELF_BOOKING',
    field: 'doctorId',
    message: {
      pt: 'Você não pode marcar uma consulta com você mesmo.',
      en: 'You cannot book an appointment with yourself.',
    },
  },
  followUpWithoutVisit: {
    code: 'FOLLOW_UP_WITHOUT_VISIT',
    field: 'visitType',
    message: {
      pt: 'Retorno só pode ser marcado com um médico com quem você já se consultou. Escolha outro tipo de consulta.',
      en: 'A follow-up can only be booked with a doctor you have already seen. Choose another visit type.',
    },
  },
  firstVisitAfterVisit: {
    code: 'FIRST_VISIT_AFTER_VISIT',
    field: 'visitType',
    message: {
      pt: 'Você já se consultou com este médico, então não pode marcar uma primeira consulta. Escolha outro tipo de consulta.',
      en: 'You have already seen this doctor, so you cannot book a first visit. Choose another visit type.',
    },
  },
} satisfies Record<string, FieldConflict>;
