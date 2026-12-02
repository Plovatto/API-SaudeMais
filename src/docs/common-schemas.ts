import './zod-extend.js';
import { z } from 'zod';
import { INTERNAL_ERROR_MESSAGE, INVALID_DATA_MESSAGE, type FieldConflict } from '../lib/app-error.js';
import type { Message } from '../lib/messages.js';
import { EXAMPLE_ACCOUNT_RESTRICTED_MESSAGE } from '../lib/example-account.js';
import { INVALID_API_KEY_MESSAGE } from '../middleware/api-key.js';
import { FORBIDDEN_MESSAGE, UNAUTHENTICATED_MESSAGE } from '../middleware/auth.js';
import { TOO_MANY_REQUESTS_MESSAGE } from '../middleware/rate-limit.js';
import { SERVER_BUSY_MESSAGE } from '../modules/users/user.password.js';
import { registry } from './registry.js';

const errorResponseSchema = registry.register(
  'ErrorResponse',
  z
    .object({
      message: z.string().openapi({
        description: 'Text in the request language (`Accept-Language`), ready to display.',
        example: 'Invalid data.',
      }),
      code: z.string().openapi({
        description: 'Stable error code.',
        example: 'VALIDATION_ERROR',
      }),
      fields: z
        .record(z.string(), z.string())
        .optional()
        .openapi({
          description: 'One message per invalid field, in the request language.',
          example: { email: 'Invalid e-mail.' },
        }),
    })
    .openapi({ description: 'Body of every error response.' }),
);

interface ErrorExample {
  message: Message;
  code: string;
  fields?: Record<string, Message>;
}

export function fieldErrorExample({ code, field, message }: FieldConflict): ErrorExample {
  return { message, code, fields: { [field]: message } };
}

function englishExample({ message, code, fields }: ErrorExample) {
  return {
    message: message.en,
    code,
    ...(fields && { fields: Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, value.en])) }),
  };
}

export function errorResponse(description: string, example: ErrorExample) {
  return {
    description,
    content: { 'application/json': { schema: errorResponseSchema, example: englishExample(example) } },
  };
}

export const internalErrorResponse = errorResponse('Unexpected server error (`INTERNAL_ERROR`).', {
  message: INTERNAL_ERROR_MESSAGE,
  code: 'INTERNAL_ERROR',
});

export const validationErrorResponse = errorResponse('Invalid data (`VALIDATION_ERROR` or `INVALID_JSON`).', {
  message: INVALID_DATA_MESSAGE,
  code: 'VALIDATION_ERROR',
  fields: { email: { pt: 'Informe um e-mail válido.', en: 'Enter a valid e-mail.' } },
});

export const unauthenticatedResponse = errorResponse('No session or an expired session (`UNAUTHENTICATED`).', {
  message: UNAUTHENTICATED_MESSAGE,
  code: 'UNAUTHENTICATED',
});

export const forbiddenResponse = errorResponse('The account does not have the required role (`FORBIDDEN`).', {
  message: FORBIDDEN_MESSAGE,
  code: 'FORBIDDEN',
});

const exampleRestricted = { message: EXAMPLE_ACCOUNT_RESTRICTED_MESSAGE, code: 'EXAMPLE_ACCOUNT_RESTRICTED' };
const exampleAccountNote =
  'the example account, which cannot make changes that the daily restore does not undo (`EXAMPLE_ACCOUNT_RESTRICTED`)';

export const exampleRestrictedResponse = errorResponse(
  `The account does not have the required role (\`FORBIDDEN\`) or is ${exampleAccountNote}.`,
  exampleRestricted,
);

export const exampleAccountResponse = errorResponse(`The account is ${exampleAccountNote}.`, exampleRestricted);

export const tooManyRequestsResponse = errorResponse(
  'Attempt limit reached (`TOO_MANY_REQUESTS`). The `RateLimit` header says when to try again.',
  {
    message: TOO_MANY_REQUESTS_MESSAGE,
    code: 'TOO_MANY_REQUESTS',
  },
);

export const serverBusyResponse = errorResponse(
  'Server busy checking other passwords (`SERVER_BUSY`). Try again shortly.',
  { message: SERVER_BUSY_MESSAGE, code: 'SERVER_BUSY' },
);

export function jsonResponse(description: string, schema: z.ZodType) {
  return { description, content: { 'application/json': { schema } } };
}

export function jsonBody(schema: z.ZodType) {
  return { content: { 'application/json': { schema } } };
}

export function conflictResponse(...conflicts: [FieldConflict, ...FieldConflict[]]) {
  const codes = [...new Set(conflicts.map(({ code }) => `\`${code}\``))].join(', ');
  return errorResponse(`Conflict with the current state (${codes}).`, fieldErrorExample(conflicts[0]));
}

export const invalidKeyResponse = errorResponse('API key missing, invalid or revoked (`INVALID_API_KEY`).', {
  message: INVALID_API_KEY_MESSAGE,
  code: 'INVALID_API_KEY',
});

export function notFoundResponse(message: Message) {
  return errorResponse('Record does not exist (`NOT_FOUND`).', { message, code: 'NOT_FOUND' });
}

export function nullableRef<T extends z.ZodType>(schema: T) {
  return z.union([schema, z.null()]);
}

export const countSchema = (description: string, example: number) =>
  z.int().nonnegative().openapi({ description, example });

export interface FileDownload {
  mediaTypes: [string, ...string[]];
  disposition: string;
  example: string;
}

export function fileResponse(description: string, { mediaTypes, disposition, example }: FileDownload) {
  return {
    description,
    headers: { 'Content-Disposition': { description: disposition, schema: { type: 'string' as const, example } } },
    content: Object.fromEntries(
      mediaTypes.map((mediaType) => [mediaType, { schema: { type: 'string' as const, format: 'binary' } }]),
    ),
  };
}
