import type { FieldConflict } from '../../lib/app-error.js';
import type { Message } from '../../lib/messages.js';

export const entryNotFound: Message = {
  pt: 'Registro não encontrado.',
  en: 'Entry not found.',
};

export const emptyUpdate: Message = {
  pt: 'Envie pelo menos um campo para mudar.',
  en: 'Send at least one field to change.',
};

export const clinicalListConflicts = {
  duplicateAllergy: {
    code: 'ALLERGY_DUPLICATE',
    field: 'substance',
    message: {
      pt: 'Esta alergia já está na lista do paciente.',
      en: 'This allergy is already on the patient list.',
    },
  },
  duplicateProblem: {
    code: 'PROBLEM_DUPLICATE',
    field: 'icdCodeId',
    message: {
      pt: 'Este problema já está ativo na lista do paciente.',
      en: 'This problem is already active on the patient list.',
    },
  },
  allergiesRecorded: {
    code: 'ALLERGIES_RECORDED',
    field: 'status',
    message: {
      pt: 'O paciente tem alergias na lista. Remova-as antes de marcar que ele nega alergias.',
      en: 'The patient has allergies on the list. Remove them before marking that they deny allergies.',
    },
  },
  alreadyConfirmed: {
    code: 'ENTRY_CONFIRMED',
    field: '_root',
    message: {
      pt: 'Este registro já foi confirmado por um médico e não pode mais ser mudado pelo paciente.',
      en: 'This entry was already confirmed by a doctor and can no longer be changed by the patient.',
    },
  },
} satisfies Record<string, FieldConflict>;

export const clinicalListRules = {
  futureDate: {
    code: 'DATE_IN_FUTURE',
    field: '_root',
    message: {
      pt: 'A data não pode ser depois de hoje.',
      en: 'The date cannot be after today.',
    },
  },
  dateOrder: {
    code: 'DATE_ORDER',
    field: '_root',
    message: {
      pt: 'A data de fim não pode ser antes da data de início.',
      en: 'The end date cannot be before the start date.',
    },
  },
  endWithoutClose: {
    code: 'END_DATE_WITHOUT_CLOSE',
    field: '_root',
    message: {
      pt: 'A data de fim só vale para um registro resolvido ou suspenso.',
      en: 'The end date only applies to a resolved or stopped entry.',
    },
  },
  icdUnavailable: {
    code: 'ICD_CODE_UNAVAILABLE',
    field: 'icdCodeId',
    message: {
      pt: 'Código CID-10 não encontrado. Busque o código de novo.',
      en: 'ICD-10 code not found. Search for the code again.',
    },
  },
  originUnavailable: {
    code: 'ORIGIN_APPOINTMENT_UNAVAILABLE',
    field: 'originAppointmentId',
    message: {
      pt: 'A consulta de origem precisa ser uma consulta deste paciente com você.',
      en: 'The originating appointment must be an appointment of this patient with you.',
    },
  },
} satisfies Record<string, FieldConflict>;
