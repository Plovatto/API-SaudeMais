import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { logger } from '../config/logger.js';
import { AppError, INTERNAL_ERROR_MESSAGE, INVALID_DATA_MESSAGE } from '../lib/app-error.js';
import type { Locale } from '../lib/locale.js';
import { translate, type Message } from '../lib/messages.js';
import { localeOf } from './locale.js';

interface ErrorBody {
  message: string;
  code: string;
  fields?: Record<string, string>;
}

const INVALID_JSON_MESSAGE: Message = {
  pt: 'O corpo da requisição não é um JSON válido.',
  en: 'The request body is not valid JSON.',
};
const PAYLOAD_TOO_LARGE_MESSAGE: Message = {
  pt: 'O corpo da requisição é grande demais.',
  en: 'The request body is too large.',
};
const BAD_REQUEST_MESSAGE: Message = { pt: 'Requisição inválida.', en: 'Invalid request.' };
export const ROUTE_NOT_FOUND_MESSAGE: Message = { pt: 'Rota não encontrada.', en: 'Route not found.' };

interface HttpClientError {
  status: number;
  type?: unknown;
}

function asHttpClientError(err: unknown): HttpClientError | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  const candidate = err as { status?: unknown; statusCode?: unknown; expose?: unknown; type?: unknown };
  const status = candidate.status ?? candidate.statusCode;
  if (typeof status !== 'number' || !Number.isInteger(status) || status < 400 || status > 499) return undefined;
  if (candidate.expose === true || err instanceof URIError) return { status, type: candidate.type };
  return undefined;
}

function zodFieldErrors(error: ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? issue.path.join('.') : '_root';
    fields[key] ??= issue.message;
  }
  return fields;
}

function toResponse(err: unknown, locale: Locale): { status: number; body: ErrorBody } {
  const text = (message: Message) => translate(message, locale);
  if (err instanceof AppError) {
    const body: ErrorBody = { message: text(err.localized), code: err.code };
    const fields = Object.entries(err.fields ?? {});
    if (fields.length > 0) body.fields = Object.fromEntries(fields.map(([key, message]) => [key, text(message)]));
    return { status: err.status, body };
  }

  if (err instanceof ZodError) {
    return {
      status: 400,
      body: { message: text(INVALID_DATA_MESSAGE), code: 'VALIDATION_ERROR', fields: zodFieldErrors(err) },
    };
  }

  const clientError = asHttpClientError(err);
  if (clientError) {
    if (clientError.type === 'entity.parse.failed') {
      return { status: 400, body: { message: text(INVALID_JSON_MESSAGE), code: 'INVALID_JSON' } };
    }
    if (clientError.type === 'entity.too.large') {
      return { status: 413, body: { message: text(PAYLOAD_TOO_LARGE_MESSAGE), code: 'PAYLOAD_TOO_LARGE' } };
    }
    return { status: clientError.status, body: { message: text(BAD_REQUEST_MESSAGE), code: 'BAD_REQUEST' } };
  }

  return { status: 500, body: { message: text(INTERNAL_ERROR_MESSAGE), code: 'INTERNAL_ERROR' } };
}

export function notFoundHandler(_req: Request, _res: Response, next: NextFunction): void {
  next(new AppError(404, 'ROUTE_NOT_FOUND', ROUTE_NOT_FOUND_MESSAGE));
}

export function errorHandler(err: unknown, req: Request, res: Response, next: NextFunction): void {
  if (res.headersSent) {
    next(err);
    return;
  }

  const { status, body } = toResponse(err, localeOf(req));
  if (status >= 500) {
    (req.log ?? logger).error({ err }, 'Unhandled error');
  }
  res.status(status).json(body);
}
