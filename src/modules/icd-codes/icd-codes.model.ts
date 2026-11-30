import '../../docs/zod-extend.js';
import { z } from 'zod';
import { icdCodeSystems } from '../../database/schema/icd-codes.js';
import { registry } from '../../docs/registry.js';
import { localized } from '../../lib/messages.js';
import { paginatedSchema, paginationQuery } from '../../lib/pagination.js';

export const ICD_PAGE_SIZE = 20;
export const MAX_ICD_SEARCH = 80;

export const icdSearchQuery = paginationQuery.extend({
  pageSize: z.coerce.number().int().min(1).max(ICD_PAGE_SIZE).default(ICD_PAGE_SIZE),
  search: z
    .string()
    .trim()
    .min(1, localized({ pt: 'Digite o código ou parte do nome.', en: 'Type the code or part of the name.' }))
    .max(
      MAX_ICD_SEARCH,
      localized({
        pt: `A busca pode ter até ${MAX_ICD_SEARCH} caracteres.`,
        en: `The search can have up to ${MAX_ICD_SEARCH} characters.`,
      }),
    )
    .openapi({
      description:
        'Começo do código (com ou sem ponto, como `I10`, `E11.9` ou `e119`) ou parte do nome, sem distinguir acentos nem maiúsculas.',
      example: 'hipertensao',
    }),
});

export const icdCodeSchema = registry.register(
  'IcdCode',
  z.object({
    id: z.uuid(),
    system: z.enum(icdCodeSystems).openapi({ description: 'Sistema de codificação.', example: 'ICD-10' }),
    version: z.string().openapi({ description: 'Versão da lista oficial.', example: 'DATASUS-2008' }),
    code: z.string().openapi({ description: 'Código com ponto.', example: 'I10' }),
    name: z.string().openapi({
      description: 'Nome oficial em português da lista CID-10 do DATASUS, nos dois idiomas da interface.',
      example: 'Hipertensão essencial (primária)',
    }),
  }),
);

export const icdCodePageSchema = registry.register('IcdCodePage', paginatedSchema(icdCodeSchema));

export type IcdSearchQuery = z.infer<typeof icdSearchQuery>;
export type IcdCode = z.infer<typeof icdCodeSchema>;
