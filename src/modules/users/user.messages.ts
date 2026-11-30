import type { FieldConflict } from '../../lib/app-error.js';
import type { Message } from '../../lib/messages.js';

export const deletedAccountName: Message = { pt: 'Conta excluída', en: 'Deleted account' };

export const sessionNotFound: Message = { pt: 'Sessão não encontrada.', en: 'Session not found.' };

export const currentSession = {
  code: 'CURRENT_SESSION',
  message: {
    pt: 'Esta é a sessão em uso. Para encerrá-la, saia da conta.',
    en: 'This is the session in use. Sign out to end it.',
  },
};

export const invalidCredentials = {
  code: 'INVALID_CREDENTIALS',
  message: { pt: 'E-mail ou senha incorretos.', en: 'Incorrect e-mail or password.' },
};

export const userInactive = {
  code: 'USER_INACTIVE',
  message: { pt: 'Esta conta está desativada.', en: 'This account is deactivated.' },
};

export const invalidCurrentPassword = {
  code: 'INVALID_CURRENT_PASSWORD',
  field: 'currentPassword',
  message: { pt: 'A senha atual está incorreta.', en: 'The current password is incorrect.' },
} satisfies FieldConflict;

export const invalidBirthDate: Message = {
  pt: 'Informe uma data de nascimento válida.',
  en: 'Enter a valid date of birth.',
};

export const birthDateInFuture = {
  birthDate: { pt: 'A data de nascimento não pode ser no futuro.', en: 'The date of birth cannot be in the future.' },
};

export const MAX_AGE_YEARS = 120;

export const birthDateTooOld = {
  birthDate: {
    pt: `Informe uma data de nascimento de até ${MAX_AGE_YEARS} anos atrás.`,
    en: `Enter a date of birth no more than ${MAX_AGE_YEARS} years ago.`,
  },
};

export const emailConflicts = {
  users_email_key: {
    code: 'EMAIL_TAKEN',
    field: 'email',
    message: { pt: 'Este e-mail já está cadastrado.', en: 'This e-mail is already registered.' },
  },
} satisfies Record<string, FieldConflict>;

export const invalidCpf: Message = {
  pt: 'Informe um CPF válido.',
  en: 'Enter a valid CPF.',
};

export const invalidSex: Message = {
  pt: 'Escolha o sexo: feminino, masculino ou intersexo.',
  en: 'Choose the sex: female, male or intersex.',
};

export const cpfUnavailable = {
  code: 'CPF_UNAVAILABLE',
  field: 'cpf',
  message: {
    pt: 'Este CPF não pode ser usado nesta conta. Se ele é seu, fale com a equipe da clínica.',
    en: 'This CPF cannot be used on this account. If it is yours, contact the clinic team.',
  },
} satisfies FieldConflict;

export const cpfLocked = {
  code: 'CPF_LOCKED',
  field: 'cpf',
  message: {
    pt: 'O CPF não pode ser alterado depois de salvo. Para corrigi-lo, fale com a equipe da clínica.',
    en: 'The CPF cannot be changed once saved. To correct it, contact the clinic team.',
  },
} satisfies FieldConflict;

export const cpfConflicts = { users_cpf_key: cpfUnavailable } satisfies Record<string, FieldConflict>;
