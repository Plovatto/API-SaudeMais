import type { Message } from '../../lib/messages.js';
import { MAX_BOOKING_HORIZON_DAYS } from '../catalog/catalog.model.js';

export const scheduleMessages = {
  profileMissing: {
    pt: 'Esta conta ainda não tem perfil médico.',
    en: 'This account does not have a doctor profile yet.',
  } satisfies Message,
  overlap: {
    code: 'OVERLAP',
    message: {
      pt: 'Esta faixa se sobrepõe a outra do mesmo dia.',
      en: 'This range overlaps another one on the same day.',
    },
  },
  outsideUnitHours: {
    code: 'OUTSIDE_UNIT_HOURS',
    message: {
      pt: 'Esta faixa fica fora do horário da unidade.',
      en: 'This range is outside the unit’s opening hours.',
    },
  },
  timeOffMissing: { pt: 'Esta data não está bloqueada.', en: 'This date is not blocked.' } satisfies Message,
  pastDate: {
    code: 'PAST_DATE',
    field: 'date',
    message: { pt: 'Escolha hoje ou uma data futura.', en: 'Choose today or a future date.' },
  },
  tooFar: {
    code: 'DATE_TOO_FAR',
    field: 'date',
    message: {
      pt: `Escolha uma data em até ${MAX_BOOKING_HORIZON_DAYS} dias.`,
      en: `Choose a date within ${MAX_BOOKING_HORIZON_DAYS} days.`,
    },
  },
  timeOffExists: {
    code: 'TIME_OFF_EXISTS',
    field: 'date',
    message: { pt: 'Esta data já está bloqueada.', en: 'This date is already blocked.' },
  },
};
