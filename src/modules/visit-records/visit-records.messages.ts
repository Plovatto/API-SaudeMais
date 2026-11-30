import type { FieldConflict } from '../../lib/app-error.js';
import type { Message } from '../../lib/messages.js';

export const noteRequired: Message = {
  pt: 'Preencha pelo menos um campo da evolução.',
  en: 'Fill in at least one field of the clinical note.',
};

export const visitRecordRules = {
  noteRequired: { code: 'NOTE_REQUIRED', field: '_root', message: noteRequired },
  examTypeUnavailable: {
    code: 'EXAM_TYPE_UNAVAILABLE',
    field: 'record.examRequests',
    message: {
      pt: 'Um dos exames pedidos não está mais no catálogo. Atualize a lista e tente de novo.',
      en: 'One of the requested exams is no longer in the catalog. Refresh the list and try again.',
    },
  },
  icdUnavailable: {
    code: 'ICD_CODE_UNAVAILABLE',
    field: 'diagnoses',
    message: {
      pt: 'Um dos códigos CID-10 não foi encontrado. Busque o código de novo.',
      en: 'One of the ICD-10 codes was not found. Search for the code again.',
    },
  },
  examRequestUnavailable: {
    code: 'EXAM_REQUEST_UNAVAILABLE',
    field: 'examRequestId',
    message: {
      pt: 'Este pedido de exame não está mais em aberto ou é de outro exame.',
      en: 'This exam request is no longer open or is for another exam.',
    },
  },
  followUpUnavailable: {
    code: 'FOLLOW_UP_UNAVAILABLE',
    field: 'followUpId',
    message: {
      pt: 'Este retorno não está mais em aberto ou é de outra especialidade.',
      en: 'This follow-up is no longer open or is for another specialty.',
    },
  },
  followUpVisitType: {
    code: 'FOLLOW_UP_VISIT_TYPE',
    field: 'visitType',
    message: {
      pt: 'A consulta de um retorno sugerido precisa ser do tipo retorno.',
      en: 'The appointment for a suggested follow-up must be a follow-up visit.',
    },
  },
} satisfies Record<string, FieldConflict>;

export const visitRecordConflicts = {
  noteLocked: {
    code: 'NOTE_LOCKED',
    field: '_root',
    message: {
      pt: 'A evolução só pode ser editada por quem atendeu, até 24 horas depois da conclusão.',
      en: 'The clinical note can only be edited by the attending doctor, up to 24 hours after completion.',
    },
  },
  versionLimit: {
    code: 'NOTE_VERSION_LIMIT',
    field: '_root',
    message: {
      pt: 'A evolução chegou ao limite de versões. Registre o que falta num adendo depois do prazo de edição.',
      en: 'The clinical note reached its version limit. Record what is missing in an addendum after the editing window.',
    },
  },
  addendumLocked: {
    code: 'ADDENDUM_LOCKED',
    field: '_root',
    message: {
      pt: 'Só quem atendeu acrescenta adendos a uma evolução já registrada, depois do prazo de edição ou do limite de versões.',
      en: 'Only the attending doctor adds addenda to a recorded clinical note, after the editing window or the version limit.',
    },
  },
  addendumLimit: {
    code: 'ADDENDUM_LIMIT',
    field: '_root',
    message: {
      pt: 'Esta consulta chegou ao limite de adendos.',
      en: 'This appointment reached its addendum limit.',
    },
  },
} satisfies Record<string, FieldConflict>;
