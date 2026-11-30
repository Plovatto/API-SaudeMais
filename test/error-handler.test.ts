import '@/lib/zod-locale.js';
import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { logger } from '@/config/logger.js';
import { AppError } from '@/lib/app-error.js';
import { localized } from '@/lib/messages.js';
import { errorHandler, notFoundHandler } from '@/middleware/error-handler.js';
import { resolveLocale } from '@/middleware/locale.js';
import { registerSchema } from '@/modules/users/user.model.js';

function buildAppThatThrows(error: unknown) {
  const app = express();
  app.use(resolveLocale);
  app.get('/sync', () => {
    throw error;
  });
  app.get('/async', () => Promise.reject(error instanceof Error ? error : new Error(String(error))));
  app.get('/zod-builtin', () => {
    z.object({ age: z.number() }).parse({});
  });
  app.get('/zod-custom', () => {
    registerSchema.parse({
      fullName: 'Ana Silva',
      email: 'ana@email.com',
      cpf: '529.982.247-25',
      sex: 'female',
      birthDate: '1986-03-12',
      password: 'curta',
      passwordConfirmation: 'curta',
      acceptTerms: true,
    });
  });
  app.get('/zod-inline', () => {
    z.string().min(3, localized({ pt: 'Muito curto.', en: 'Too short.' })).parse('a');
  });
  app.get('/users/:id', (req, res) => {
    res.json({ id: req.params.id });
  });
  app.get('/partial', (_req, res) => {
    res.write('partial');
    throw new Error('after headers');
  });
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('errorHandler', () => {
  it('turns an AppError into its status and body', async () => {
    const app = buildAppThatThrows(new AppError(409, 'EMAIL_TAKEN', { pt: 'E-mail já cadastrado.', en: 'E-mail already registered.' }));

    const response = await request(app).get('/sync');

    expect(response.status).toBe(409);
    expect(response.body).toEqual({ message: 'E-mail já cadastrado.', code: 'EMAIL_TAKEN' });
  });

  it('includes field errors when the AppError has them', async () => {
    const app = buildAppThatThrows(
      new AppError(
        422,
        'OVERLAP',
        { pt: 'Faixas sobrepostas.', en: 'Overlapping ranges.' },
        { 'ranges.1': { pt: 'Sobrepõe a faixa anterior.', en: 'Overlaps the previous range.' } },
      ),
    );

    const response = await request(app).get('/sync');

    expect(response.status).toBe(422);
    expect(response.body).toEqual({
      message: 'Faixas sobrepostas.',
      code: 'OVERLAP',
      fields: { 'ranges.1': 'Sobrepõe a faixa anterior.' },
    });
  });

  it('omits empty field errors', async () => {
    const app = buildAppThatThrows(new AppError(422, 'RULE', { pt: 'Regra violada.', en: 'Rule violated.' }, {}));

    const response = await request(app).get('/sync');

    expect(response.body).toEqual({ message: 'Regra violada.', code: 'RULE' });
  });

  it('handles rejected promises from async handlers', async () => {
    const app = buildAppThatThrows(new AppError(403, 'FORBIDDEN', { pt: 'Acesso negado.', en: 'Access denied.' }));

    const response = await request(app).get('/async');

    expect(response.status).toBe(403);
    expect(response.body).toEqual({ message: 'Acesso negado.', code: 'FORBIDDEN' });
  });

  it('turns a ZodError into 400 with one Portuguese message per field', async () => {
    const schema = z.object({ email: z.email('E-mail inválido.'), age: z.number() });
    const result = schema.safeParse({ email: 'nope' });
    const app = buildAppThatThrows(result.error);

    const response = await request(app).get('/sync');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      message: 'Dados inválidos.',
      code: 'VALIDATION_ERROR',
      fields: { email: 'E-mail inválido.', age: 'Entrada inválida: esperava um número, recebeu um valor "undefined"' },
    });
  });

  it('keeps the first message per field, joins nested paths and uses _root for the whole value', async () => {
    const root = z.string().min(8, 'curta').regex(/\d/, 'sem dígito').safeParse('abc');
    const nested = z.object({ items: z.array(z.object({ name: z.string().min(1, 'vazio') })) }).safeParse({
      items: [{ name: 'ok' }, { name: '' }],
    });

    const rootResponse = await request(buildAppThatThrows(root.error)).get('/sync');
    const nestedResponse = await request(buildAppThatThrows(nested.error)).get('/sync');

    expect((rootResponse.body as { fields: unknown }).fields).toEqual({ _root: 'curta' });
    expect((nestedResponse.body as { fields: unknown }).fields).toEqual({ 'items.1.name': 'vazio' });
  });

  it('hides unexpected errors behind a generic 500 and logs the original error', async () => {
    const spy = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    const app = buildAppThatThrows(new Error('connection string postgres://user:pass@host/db'));

    const response = await request(app).get('/sync');

    expect(response.status).toBe(500);
    expect(response.body).toEqual({ message: 'Erro interno do servidor.', code: 'INTERNAL_ERROR' });
    expect(spy).toHaveBeenCalledWith(
      { err: expect.objectContaining({ message: expect.stringContaining('postgres://') as unknown }) as unknown },
      'Unhandled error',
    );
  });

  it('logs AppErrors with a 5xx status but not 4xx ones', async () => {
    const spy = vi.spyOn(logger, 'error').mockImplementation(() => undefined);

    await request(buildAppThatThrows(new AppError(409, 'CONFLICT', { pt: 'Conflito.', en: 'Conflict.' }))).get('/sync');
    expect(spy).not.toHaveBeenCalled();

    const response = await request(buildAppThatThrows(new AppError(503, 'UNAVAILABLE', { pt: 'Indisponível.', en: 'Unavailable.' }))).get('/sync');
    expect(response.status).toBe(503);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('treats thrown non-error values as 500', async () => {
    vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    const app = buildAppThatThrows('just a string');

    const response = await request(app).get('/sync');

    expect(response.status).toBe(500);
    expect(response.body).toEqual({ message: 'Erro interno do servidor.', code: 'INTERNAL_ERROR' });
  });

  it('does not trust the status of errors from other libraries', async () => {
    vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    const sdkError = Object.assign(new Error('upstream unauthorized'), { status: 401, type: 'sdk.auth' });

    const response = await request(buildAppThatThrows(sdkError)).get('/sync');

    expect(response.status).toBe(500);
  });

  it('does not trust a non-integer status even when marked as exposable', async () => {
    vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    const odd = Object.assign(new Error('odd'), { status: 404.5, expose: true });

    const response = await request(buildAppThatThrows(odd)).get('/sync');

    expect(response.status).toBe(500);
  });

  it('answers a URL parameter that cannot be decoded with 400', async () => {
    const response = await request(buildAppThatThrows(null)).get('/users/%E0%A4%A');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ message: 'Requisição inválida.', code: 'BAD_REQUEST' });
  });

  it('hands errors after headers were sent to Express, which closes the connection', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const spy = vi.spyOn(logger, 'error').mockImplementation(() => undefined);

    await expect(request(buildAppThatThrows(null)).get('/partial')).rejects.toThrow();
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('errorHandler locale', () => {
  const english = { 'Accept-Language': 'en' };

  it('renders an AppError message and field errors in English', async () => {
    const app = buildAppThatThrows(
      new AppError(
        422,
        'OVERLAP',
        { pt: 'Faixas sobrepostas.', en: 'Overlapping ranges.' },
        { 'ranges.1': { pt: 'Sobrepõe a faixa anterior.', en: 'Overlaps the previous range.' } },
      ),
    );

    const response = await request(app).get('/sync').set(english);

    expect(response.body).toEqual({
      message: 'Overlapping ranges.',
      code: 'OVERLAP',
      fields: { 'ranges.1': 'Overlaps the previous range.' },
    });
    expect(response.headers['content-language']).toBe('en');
  });

  it('keeps Portuguese as the default and for unsupported languages', async () => {
    const app = buildAppThatThrows(new AppError(409, 'CONFLICT', { pt: 'Conflito.', en: 'Conflict.' }));

    const fallback = await request(app).get('/sync');
    const unsupported = await request(app).get('/sync').set('Accept-Language', 'fr');

    expect((fallback.body as { message: string }).message).toBe('Conflito.');
    expect((unsupported.body as { message: string }).message).toBe('Conflito.');
  });

  it('renders zod built-in issues in English and in Portuguese', async () => {
    const app = buildAppThatThrows(new Error('unused'));

    const en = await request(app).get('/zod-builtin').set(english);
    const pt = await request(app).get('/zod-builtin');

    expect(en.status).toBe(400);
    expect((en.body as { fields: { age: string } }).fields.age).toMatch(/^Invalid input: expected number/);
    expect((pt.body as { fields: { age: string } }).fields.age).toMatch(/^Entrada inválida: esperava/);
  });

  it('renders custom zod messages in the request language', async () => {
    const app = buildAppThatThrows(new Error('unused'));

    const en = await request(app).get('/zod-inline').set(english);
    const pt = await request(app).get('/zod-inline');

    expect((en.body as { fields: unknown }).fields).toEqual({ _root: 'Too short.' });
    expect((pt.body as { fields: unknown }).fields).toEqual({ _root: 'Muito curto.' });
  });

  it('renders the short password message of the register schema in English', async () => {
    const app = buildAppThatThrows(new Error('unused'));

    const en = await request(app).get('/zod-custom').set(english);
    const pt = await request(app).get('/zod-custom');

    expect((en.body as { fields: unknown }).fields).toEqual({
      password: 'The password must have at least 8 characters.',
    });
    expect((pt.body as { fields: unknown }).fields).toEqual({
      password: 'A senha precisa ter pelo menos 8 caracteres.',
    });
  });
});

describe('AppError', () => {
  it('rejects statuses that are not client or server errors', () => {
    expect(() => new AppError(200, 'OK', { pt: 'ok', en: 'ok' })).toThrow(RangeError);
    expect(() => new AppError(999, 'X', { pt: 'x', en: 'x' })).toThrow(RangeError);
  });
});
