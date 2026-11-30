import type { FieldConflict } from '../../lib/app-error.js';
import type { Message } from '../../lib/messages.js';

export const userNotFound: Message = { pt: 'Usuário não encontrado.', en: 'User not found.' };
export const doctorProfileNotFound: Message = {
  pt: 'Esta conta não tem perfil médico.',
  en: 'This account has no doctor profile.',
};

export const adminConflicts = {
  selfOrLastAdmin: {
    code: 'SELF_OR_LAST_ADMIN',
    field: '_root',
    message: {
      pt: 'Você não pode desativar nem tirar o perfil de administrador da própria conta, nem deixar o sistema sem administradores.',
      en: 'You cannot deactivate your own account or remove its admin role, nor leave the system without admins.',
    },
  },
  inactive: {
    code: 'USER_INACTIVE',
    field: '_root',
    message: {
      pt: 'A conta está desativada; reative-a antes.',
      en: 'The account is deactivated; reactivate it first.',
    },
  },
  anonymized: {
    code: 'ACCOUNT_ANONYMIZED',
    field: '_root',
    message: {
      pt: 'A pessoa excluiu esta conta; ela não pode ser reativada nem alterada.',
      en: 'This account was deleted by its owner; it cannot be reactivated or changed.',
    },
  },
  registryTaken: {
    code: 'REGISTRY_TAKEN',
    field: 'registryNumber',
    message: {
      pt: 'Este registro profissional já pertence a outro médico.',
      en: 'This professional registration already belongs to another doctor.',
    },
  },
  cpfTaken: {
    code: 'CPF_TAKEN',
    field: 'cpf',
    message: {
      pt: 'Este CPF já pertence a outra conta.',
      en: 'This CPF already belongs to another account.',
    },
  },
  profileExists: {
    code: 'DOCTOR_PROFILE_EXISTS',
    field: '_root',
    message: { pt: 'Esta conta já tem perfil médico.', en: 'This account already has a doctor profile.' },
  },
  futureAppointments: {
    code: 'HAS_FUTURE_APPOINTMENTS',
    field: '_root',
    message: {
      pt: 'O médico tem consultas futuras; elas precisam ser canceladas antes da mudança.',
      en: 'The doctor has upcoming appointments; they must be canceled before the change.',
    },
  },
  specialtyInUse: {
    code: 'SPECIALTY_HAS_FUTURE_APPOINTMENTS',
    field: 'specialties',
    message: {
      pt: 'O médico tem consultas futuras numa especialidade removida; cancele-as antes de remover a especialidade.',
      en: 'The doctor has upcoming appointments in a removed specialty; cancel them before removing the specialty.',
    },
  },
  resetNotSent: {
    code: 'RESET_NOT_SENT',
    field: '_root',
    message: {
      pt: 'Um link foi enviado há pouco ou o limite de links foi atingido. Tente mais tarde.',
      en: 'A link was sent recently or the link limit has been reached. Try again later.',
    },
  },
} satisfies Record<string, FieldConflict>;

export const unavailable = {
  specialty: {
    code: 'SPECIALTY_UNAVAILABLE',
    field: 'specialties',
    message: { pt: 'Escolha só especialidades ativas.', en: 'Choose active specialties only.' },
  },
  council: {
    code: 'SPECIALTY_COUNCIL_MISMATCH',
    field: 'specialties',
    message: {
      pt: 'Todas as especialidades precisam ser do mesmo conselho profissional.',
      en: 'All specialties must belong to the same professional council.',
    },
  },
  unit: {
    code: 'UNIT_UNAVAILABLE',
    field: 'unitId',
    message: { pt: 'Escolha uma unidade ativa.', en: 'Choose an active unit.' },
  },
} satisfies Record<string, FieldConflict>;

export const specialtyLimit = (limit: number): FieldConflict => ({
  code: 'SPECIALTY_LIMIT',
  field: 'specialties',
  message: {
    pt: `Cada médico pode ter no máximo ${limit} ${limit === 1 ? 'especialidade' : 'especialidades'}.`,
    en: `Each doctor may have at most ${limit} ${limit === 1 ? 'specialty' : 'specialties'}.`,
  },
});

export const inDoctorProfile = (conflict: FieldConflict): FieldConflict => ({
  ...conflict,
  field: `doctorProfile.${conflict.field}`,
});
