import { MAX_ACTIVE_CATALOG_ITEMS } from '../../database/schema/catalog.js';
import type { Message } from '../../lib/messages.js';

export type CatalogEntity = 'specialty' | 'unit' | 'exam_type';

export const notFoundMessages: Record<CatalogEntity, Message> = {
  specialty: { pt: 'Especialidade não encontrada.', en: 'Specialty not found.' },
  unit: { pt: 'Unidade não encontrada.', en: 'Unit not found.' },
  exam_type: { pt: 'Tipo de exame não encontrado.', en: 'Exam type not found.' },
};

import type { FieldConflict as Conflict } from '../../lib/app-error.js';

export type { Conflict };

export const uniqueConflicts = {
  specialties_name_key: {
    code: 'NAME_TAKEN',
    field: 'name',
    message: { pt: 'Já existe uma especialidade com esse nome.', en: 'A specialty with this name already exists.' },
  },
  units_name_key: {
    code: 'NAME_TAKEN',
    field: 'name',
    message: { pt: 'Já existe uma unidade com esse nome.', en: 'A unit with this name already exists.' },
  },
  exam_types_name_key: {
    code: 'NAME_TAKEN',
    field: 'name',
    message: { pt: 'Já existe um tipo de exame com esse nome.', en: 'An exam type with this name already exists.' },
  },
  exam_types_code_key: {
    code: 'CODE_TAKEN',
    field: 'code',
    message: { pt: 'Já existe um tipo de exame com esse código.', en: 'An exam type with this code already exists.' },
  },
} satisfies Record<string, Conflict>;

export const CATALOG_LIMIT_CODE = 'CATALOG_LIMIT_REACHED';

export const catalogLimitMessages: Record<CatalogEntity, Message> = {
  specialty: {
    pt: `O limite de ${MAX_ACTIVE_CATALOG_ITEMS} especialidades ativas foi atingido; desative uma antes de continuar.`,
    en: `The limit of ${MAX_ACTIVE_CATALOG_ITEMS} active specialties has been reached; deactivate one before continuing.`,
  },
  unit: {
    pt: `O limite de ${MAX_ACTIVE_CATALOG_ITEMS} unidades ativas foi atingido; desative uma antes de continuar.`,
    en: `The limit of ${MAX_ACTIVE_CATALOG_ITEMS} active units has been reached; deactivate one before continuing.`,
  },
  exam_type: {
    pt: `O limite de ${MAX_ACTIVE_CATALOG_ITEMS} tipos de exame ativos foi atingido; desative um antes de continuar.`,
    en: `The limit of ${MAX_ACTIVE_CATALOG_ITEMS} active exam types has been reached; deactivate one before continuing.`,
  },
};

export const examTypeInactive: Conflict = {
  code: 'EXAM_TYPE_INACTIVE',
  field: 'isActive',
  message: {
    pt: 'Este tipo de exame está inativo; ative-o antes de oferecê-lo.',
    en: 'This exam type is inactive; activate it before offering it.',
  },
};

export const councilInUse: Conflict = {
  code: 'COUNCIL_IN_USE',
  field: 'council',
  message: {
    pt: 'Há médicos nesta especialidade; o conselho não pode ser alterado.',
    en: 'There are doctors in this specialty; the council cannot be changed.',
  },
};

export const inUse: Conflict = {
  code: 'IN_USE',
  field: 'isActive',
  message: {
    pt: 'Há agendamentos futuros ligados a este cadastro; ele não pode ser desativado.',
    en: 'There are upcoming bookings linked to this record; it cannot be deactivated.',
  },
};

export const capacityInUse: Conflict = {
  code: 'IN_USE',
  field: 'capacityPerSlot',
  message: {
    pt: 'Há exames marcados ou em andamento acima desta capacidade; ela não pode ser reduzida.',
    en: 'There are scheduled or ongoing exams above this capacity; it cannot be reduced.',
  },
};

export const activeLimitAboveBookings = {
  maxActiveAppointments: {
    pt: 'O limite de consultas não pode passar do limite de agendamentos.',
    en: 'The appointment limit cannot exceed the booking limit.',
  },
  maxActiveExams: {
    pt: 'O limite de exames não pode passar do limite de agendamentos.',
    en: 'The exam limit cannot exceed the booking limit.',
  },
} satisfies Record<'maxActiveAppointments' | 'maxActiveExams', Message>;
