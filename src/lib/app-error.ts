import type { Message } from './messages.js';

export type FieldErrors = Record<string, Message>;

export interface FieldConflict {
  code: string;
  field: string;
  message: Message;
}

export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly localized: Message;
  readonly fields: FieldErrors | undefined;

  constructor(status: number, code: string, message: Message, fields?: FieldErrors) {
    if (!Number.isInteger(status) || status < 400 || status > 599) {
      throw new RangeError(`AppError status must be between 400 and 599, received ${status}`);
    }
    super(message.pt);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.localized = message;
    this.fields = fields;
  }
}

export const INVALID_DATA_MESSAGE: Message = { pt: 'Dados inválidos.', en: 'Invalid data.' };

export const INTERNAL_ERROR_MESSAGE: Message = { pt: 'Erro interno do servidor.', en: 'Internal server error.' };

export function invalidData(fields: FieldErrors): AppError {
  return new AppError(400, 'VALIDATION_ERROR', INVALID_DATA_MESSAGE, fields);
}

export function unprocessable(code: string, message: Message, fields?: FieldErrors): AppError {
  return new AppError(422, code, message, fields);
}

export function unprocessableField({ code, field, message }: FieldConflict): AppError {
  return unprocessable(code, message, { [field]: message });
}

export function conflictError({ code, field, message }: FieldConflict): AppError {
  return new AppError(409, code, message, { [field]: message });
}

export function notFound(message: Message): AppError {
  return new AppError(404, 'NOT_FOUND', message);
}
