import { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import './zod-extend.js';

export const registry = new OpenAPIRegistry();

export const acceptLanguageHeader = registry.registerParameter(
  'AcceptLanguage',
  z
    .string()
    .optional()
    .openapi({
      param: {
        name: 'Accept-Language',
        in: 'header',
        description:
          'Accepted languages, as the browser sends them. The first supported language (`pt` or `en`) in order of preference wins; with none supported, the response comes out in Portuguese.',
      },
      example: 'en-US,en;q=0.9',
    }),
);

export const sessionAuth = registry.registerComponent('securitySchemes', 'sessionAuth', {
  type: 'http',
  scheme: 'bearer',
  description: 'Session token obtained at login, sent as "Authorization: Bearer <token>".',
});

export interface OperationSecurity {
  security: Record<string, string[]>[];
}

export const publicSecurity: OperationSecurity = { security: [] };

export const sessionSecurity: OperationSecurity = { security: [{ [sessionAuth.name]: [] }] };

const labApiKey = registry.registerComponent('securitySchemes', 'labApiKey', {
  type: 'apiKey',
  in: 'header',
  name: 'X-Api-Key',
  description: 'Laboratory API key, created by the administrator and shown only once.',
});

export const labKeySecurity: OperationSecurity = { security: [{ [labApiKey.name]: [] }] };

const signatureApiKey = registry.registerComponent('securitySchemes', 'signatureApiKey', {
  type: 'apiKey',
  in: 'header',
  name: 'X-Api-Key',
  description: 'API key of the signature provider (`signature` scope, `ssig_` prefix), created by the administrator and shown only once.',
});

export const signatureKeySecurity: OperationSecurity = { security: [{ [signatureApiKey.name]: [] }] };
