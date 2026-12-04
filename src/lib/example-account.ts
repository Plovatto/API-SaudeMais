import { AppError } from './app-error.js';
import type { Message } from './messages.js';

export const EXAMPLE_ACCOUNT_ID = '0198f0c0-0000-7000-8000-000000000c01';

export const EXAMPLE_PATIENT_EMAIL = 'paciente@saudemais.test';
export const EXAMPLE_DOCTOR_EMAIL = 'medico@saudemais.test';

const EXAMPLE_EMAILS: readonly string[] = [EXAMPLE_PATIENT_EMAIL, EXAMPLE_DOCTOR_EMAIL];

export const EXAMPLE_ACCOUNT_RESTRICTED_MESSAGE: Message = {
  pt: 'A conta de exemplo não pode fazer alterações que a restauração diária não desfaz.',
  en: 'The example account cannot make changes that the daily restore does not undo.',
};

const EXAMPLE_OWN_PROFILE_MESSAGE: Message = {
  pt: 'As contas de exemplo não podem alterar os próprios dados, a senha ou as sessões, nem excluir a conta.',
  en: 'The example accounts cannot change their own details, password or sessions, or delete the account.',
};

interface AccountRef {
  id: string;
  email: string;
}

function restricted(message: Message): AppError {
  return new AppError(403, 'EXAMPLE_ACCOUNT_RESTRICTED', message);
}

function changesAny<T extends object>(
  changes: Partial<Record<keyof T, unknown>>,
  current: T,
  fields: readonly (keyof T)[],
): boolean {
  return fields.some((field) => changes[field] !== undefined && changes[field] !== current[field]);
}

function isExampleLogin({ id, email }: AccountRef): boolean {
  return id === EXAMPLE_ACCOUNT_ID || EXAMPLE_EMAILS.includes(email.trim().toLowerCase());
}

export function refuseExampleEscalation(actorId: string | null): void {
  if (actorId === EXAMPLE_ACCOUNT_ID) throw restricted(EXAMPLE_ACCOUNT_RESTRICTED_MESSAGE);
}

export function refuseExampleChanges<T extends object>(
  actorId: string | null,
  changes: Partial<Record<keyof T, unknown>>,
  current: T,
  fields: readonly (keyof T)[],
): void {
  if (changesAny(changes, current, fields)) refuseExampleEscalation(actorId);
}

export function refuseExampleOwnAction(account: AccountRef): void {
  if (isExampleLogin(account)) throw restricted(EXAMPLE_OWN_PROFILE_MESSAGE);
}

export function refuseExampleOwnProfile<T extends object>(
  account: AccountRef,
  changes: Partial<Record<keyof T, unknown>>,
  current: T,
  fields: readonly (keyof T)[],
): void {
  if (isExampleLogin(account) && changesAny(changes, current, fields)) throw restricted(EXAMPLE_OWN_PROFILE_MESSAGE);
}
