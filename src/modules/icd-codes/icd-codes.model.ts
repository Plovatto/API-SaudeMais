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
        'Start of the code (with or without the dot, such as `I10`, `E11.9` or `e119`) or part of the official Portuguese name, ignoring accents and letter case.',
      example: 'hipertensao',
    }),
});

export const icdCodeSchema = registry.register(
  'IcdCode',
  z.object({
    id: z.uuid(),
    system: z.enum(icdCodeSystems).openapi({ description: 'Coding system.', example: 'ICD-10' }),
    version: z.string().openapi({ description: 'Version of the official list.', example: 'DATASUS-2008' }),
    code: z.string().openapi({ description: 'Code with the dot.', example: 'I10' }),
    name: z.string().openapi({
      description:
        'Name from the official DATASUS ICD-10 list, which is in Portuguese. In the request language `en` it comes machine translated, and the translation is cached.',
      example: 'Essential (primary) hypertension',
    }),
  }),
);

export const icdCodePageSchema = registry.register('IcdCodePage', paginatedSchema(icdCodeSchema));

export type IcdSearchQuery = z.infer<typeof icdSearchQuery>;
export type IcdCode = z.infer<typeof icdCodeSchema>;
