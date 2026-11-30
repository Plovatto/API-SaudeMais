import type { BookingKind } from '../../database/schema/bookings.js';
import { errorResponse } from '../../docs/common-schemas.js';
import type { FieldConflict } from '../../lib/app-error.js';
import type { Message } from '../../lib/messages.js';

type ActiveLimitScope = BookingKind | 'total';

export const patientConflict: FieldConflict = {
  code: 'PATIENT_CONFLICT',
  field: 'startsAt',
  message: {
    pt: 'Você já tem um agendamento que coincide com este horário.',
    en: 'You already have a booking at this time.',
  },
};

export const patientIdentityIncomplete: { code: string; message: Message } = {
  code: 'PATIENT_IDENTITY_INCOMPLETE',
  message: {
    pt: 'Para agendar, complete no seu perfil o CPF, o sexo e a data de nascimento.',
    en: 'To book, add your CPF, sex and date of birth to your profile.',
  },
};

export const identityRequirementDoc = `Conta sem CPF, sexo ou data de nascimento não agenda (\`${patientIdentityIncomplete.code}\`); veja \`identityComplete\` em \`GET /api/me\`.`;

interface ActiveLimitWording {
  one: Message;
  many: Message;
  adviceOne: Message;
  adviceMany: Message;
}

const activeLimitWording: Record<ActiveLimitScope, ActiveLimitWording> = {
  total: {
    one: { pt: 'agendamento ativo', en: 'active booking' },
    many: { pt: 'agendamentos ativos', en: 'active bookings' },
    adviceOne: {
      pt: 'Cancele-o ou aguarde a data dele para marcar outro.',
      en: 'Cancel it or wait until its date to book another.',
    },
    adviceMany: {
      pt: 'Cancele um ou aguarde a data de um deles para marcar outro.',
      en: 'Cancel one or wait until the date of one of them to book another.',
    },
  },
  appointment: {
    one: { pt: 'consulta ativa', en: 'active appointment' },
    many: { pt: 'consultas ativas', en: 'active appointments' },
    adviceOne: {
      pt: 'Cancele-a ou aguarde a data dela para marcar outra.',
      en: 'Cancel it or wait until its date to book another.',
    },
    adviceMany: {
      pt: 'Cancele uma ou aguarde a data de uma delas para marcar outra.',
      en: 'Cancel one or wait until the date of one of them to book another.',
    },
  },
  exam: {
    one: { pt: 'exame ativo', en: 'active exam' },
    many: { pt: 'exames ativos', en: 'active exams' },
    adviceOne: {
      pt: 'Cancele-o ou aguarde a data dele para marcar outro.',
      en: 'Cancel it or wait until its date to book another.',
    },
    adviceMany: {
      pt: 'Cancele um ou aguarde a data de um deles para marcar outro.',
      en: 'Cancel one or wait until the date of one of them to book another.',
    },
  },
};

export function activeLimit(scope: ActiveLimitScope, limit: number): FieldConflict {
  const { one, many, adviceOne, adviceMany } = activeLimitWording[scope];
  const single = limit === 1;
  const unit = single ? one : many;
  const advice = single ? adviceOne : adviceMany;
  return {
    code: 'ACTIVE_LIMIT',
    field: '_root',
    message: {
      pt: `Você atingiu o limite de ${limit} ${unit.pt}. ${advice.pt}`,
      en: `You have reached the limit of ${limit} ${unit.en}. ${advice.en}`,
    },
  };
}

export const notStarted: FieldConflict = {
  code: 'NOT_STARTED',
  field: '_root',
  message: {
    pt: 'Esta consulta ainda não começou. Inicie o atendimento ou conclua e registre a falta a partir do horário de início.',
    en: 'This appointment has not started yet. Start the visit, or complete it or record a no-show from the start time.',
  },
};

export const arrivalNotOpen: FieldConflict = {
  code: 'ARRIVAL_NOT_OPEN',
  field: '_root',
  message: {
    pt: 'A chegada só pode ser registrada no dia da consulta, a partir de 1 hora antes do início.',
    en: 'The arrival can only be recorded on the day of the appointment, from 1 hour before it starts.',
  },
};

export const patientArrived: FieldConflict = {
  code: 'PATIENT_ARRIVED',
  field: '_root',
  message: {
    pt: 'A chegada deste paciente foi registrada. Desfaça a chegada antes de registrar a falta ou, se o atendimento já começou, conclua a consulta.',
    en: 'This patient’s arrival was recorded. Undo the arrival before recording a no-show or, if the visit has started, complete it.',
  },
};

export const rescheduleConflicts = {
  windowClosed: {
    code: 'RESCHEDULE_WINDOW_CLOSED',
    field: '_root',
    message: {
      pt: 'Falta pouco para o horário e este agendamento não pode mais ser reagendado. Você ainda pode cancelá-lo.',
      en: 'It is too close to the scheduled time, so this booking can no longer be rescheduled. You can still cancel it.',
    },
  },
  limit: {
    code: 'RESCHEDULE_LIMIT',
    field: '_root',
    message: {
      pt: 'Este agendamento já foi reagendado o máximo de vezes permitido.',
      en: 'This booking has already been rescheduled the maximum number of times allowed.',
    },
  },
} satisfies Record<string, FieldConflict>;

export const sameSlot: FieldConflict = {
  code: 'SAME_SLOT',
  field: 'newStartsAt',
  message: { pt: 'Escolha um horário diferente do atual.', en: 'Choose a time different from the current one.' },
};

export const sameSlotResponse = errorResponse(
  'A nova vaga não existe (`OUTSIDE_AVAILABILITY`), cai em dia de unidade fechada (`UNIT_CLOSED`, no campo `newStartsAt`) ou é o horário atual (`SAME_SLOT`).',
  { message: sameSlot.message, code: sameSlot.code, fields: { [sameSlot.field]: sameSlot.message } },
);
