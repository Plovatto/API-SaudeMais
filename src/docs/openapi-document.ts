import { OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import { apiDescription } from './api-description.js';
import { registry } from './registry.js';
import { tagList } from './tags.js';

export type OpenApiDocument = ReturnType<OpenApiGeneratorV31['generateDocument']>;

export function generateOpenApiDocument(): OpenApiDocument {
  return new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'Saúde+ API',
      version: '2.0.0',
      description: apiDescription,
      contact: { name: 'Plovatto', url: 'https://github.com/Plovatto' },
      license: { name: 'MIT', identifier: 'MIT' },
    },
    servers: [{ url: '/', description: 'Server of this page' }],
    tags: [...tagList],
    externalDocs: { description: 'Source code and instructions', url: 'https://github.com/Plovatto/API-SaudeMais' },
  });
}
