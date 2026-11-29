import '../../docs/zod-extend.js';
import { z } from 'zod';
import { registry } from '../../docs/registry.js';
import { localized } from '../../lib/messages.js';
import { currentPassword } from '../users/user.model.js';
import { confirmationMismatch, DELETION_CONFIRMATION_WORD } from './privacy.messages.js';

const confirmationWords = new Set(Object.values(DELETION_CONFIRMATION_WORD));

export const deletionRequestSchema = registry.register(
  'AccountDeletionRequest',
  z.strictObject({
    currentPassword,
    confirmation: z
      .string()
      .max(32)
      .refine((value) => confirmationWords.has(value.trim().toUpperCase()), localized(confirmationMismatch))
      .openapi({
        description: `Palavra de confirmação digitada pela pessoa: \`${DELETION_CONFIRMATION_WORD.pt}\` ou \`${DELETION_CONFIRMATION_WORD.en}\`, sem diferenciar maiúsculas.`,
        example: DELETION_CONFIRMATION_WORD.pt,
      }),
  }),
);

export const consentsSchema = registry.register(
  'Consents',
  z.object({
    currentVersion: z.string().openapi({
      description: 'Versão em vigor dos termos de uso e da política de privacidade.',
      example: '2026-11-13',
    }),
    acceptances: z
      .array(
        z.object({
          version: z.string().openapi({ example: '2026-11-13' }),
          acceptedAt: z.iso.datetime(),
        }),
      )
      .openapi({ description: 'Aceites da conta, do mais recente para o mais antigo. Conta criada pela clínica pode não ter nenhum.' }),
  }),
);

export type Consents = z.infer<typeof consentsSchema>;
export type DeletionRequest = z.infer<typeof deletionRequestSchema>;
