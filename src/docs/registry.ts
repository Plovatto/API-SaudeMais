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
          'Idiomas aceitos, como o navegador envia. Vale o primeiro idioma suportado (`pt` ou `en`) pela ordem de preferência; sem nenhum suportado, a resposta sai em português.',
      },
      example: 'en-US,en;q=0.9',
    }),
);

export const sessionAuth = registry.registerComponent('securitySchemes', 'sessionAuth', {
  type: 'http',
  scheme: 'bearer',
  description: 'Token de sessão obtido no login, enviado como "Authorization: Bearer <token>".',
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
  description: 'Chave de API do laboratório, criada pelo administrador e exibida uma única vez.',
});

export const labKeySecurity: OperationSecurity = { security: [{ [labApiKey.name]: [] }] };

const signatureApiKey = registry.registerComponent('securitySchemes', 'signatureApiKey', {
  type: 'apiKey',
  in: 'header',
  name: 'X-Api-Key',
  description: 'Chave de API do provedor de assinatura (escopo `signature`, prefixo `ssig_`), criada pelo administrador e exibida uma única vez.',
});

export const signatureKeySecurity: OperationSecurity = { security: [{ [signatureApiKey.name]: [] }] };
