import { AppError } from './app-error.js';
import type { Message } from './messages.js';

export const EXAMPLE_ACCOUNT_ID = '0198f0c0-0000-7000-8000-000000000c01';

export const EXAMPLE_ACCOUNT_RESTRICTED_MESSAGE: Message = {
  pt: 'A conta de exemplo não pode fazer alterações que a restauração diária não desfaz.',
  en: 'The example account cannot make changes that the daily restore does not undo.',
};

export function refuseExampleEscalation(actorId: string | null): void {
  if (actorId === EXAMPLE_ACCOUNT_ID) {
    throw new AppError(403, 'EXAMPLE_ACCOUNT_RESTRICTED', EXAMPLE_ACCOUNT_RESTRICTED_MESSAGE);
  }
}
