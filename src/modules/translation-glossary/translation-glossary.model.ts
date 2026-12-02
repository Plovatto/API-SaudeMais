import '../../docs/zod-extend.js';
import { z } from 'zod';
import {
  BUILT_IN_KEY_PATTERN,
  MAX_BUILT_IN_KEY,
  MAX_GLOSSARY_TERM,
  MAX_GLOSSARY_TERMS,
} from '../../database/schema/translation-glossary.js';
import { registry } from '../../docs/registry.js';
import { localized, type Message } from '../../lib/messages.js';
import { paginatedSchema, paginationQuery } from '../../lib/pagination.js';
import { searchText } from '../../lib/search.js';
import { boundedText } from '../../lib/text.js';
import { fold } from '../../translation/text.js';
import { termsNotAllowed, termsRequired } from './translation-glossary.messages.js';

export const glossaryOrigins = ['built_in', 'override', 'custom', 'orphaned'] as const;
export type GlossaryOrigin = (typeof glossaryOrigins)[number];

const languageLabels = {
  pt: { pt: 'Os termos em português', en: 'The Portuguese terms' },
  en: { pt: 'Os termos em inglês', en: 'The English terms' },
  es: { pt: 'Os termos em espanhol', en: 'The Spanish terms' },
} as const satisfies Record<string, Message>;

export const normalizeTerm = (value: string) => value.normalize('NFC').replace(/\s+/gu, ' ').trim();

const term = z
  .string()
  .transform(normalizeTerm)
  .pipe(
    boundedText({ pt: 'Cada termo', en: 'Each term' }, 1, MAX_GLOSSARY_TERM).refine(
      (value) => /[\p{L}\p{N}]/u.test(value),
      localized({ pt: 'Cada termo precisa ter letras ou números.', en: 'Each term needs letters or digits.' }),
    ),
  );

const termList = (label: Message, example: string[]) =>
  z
    .array(term)
    .min(1, localized({ pt: `${label.pt} precisam de ao menos um termo.`, en: `${label.en} need at least one term.` }))
    .max(
      MAX_GLOSSARY_TERMS,
      localized({
        pt: `${label.pt} aceitam até ${MAX_GLOSSARY_TERMS} termos.`,
        en: `${label.en} accept up to ${MAX_GLOSSARY_TERMS} terms.`,
      }),
    )
    .refine(
      (values) => new Set(values.map(fold)).size === values.length,
      localized({ pt: `${label.pt} não podem se repetir.`, en: `${label.en} cannot repeat.` }),
    )
    .openapi({ example });

const termsInput = z
  .strictObject({
    pt: termList(languageLabels.pt, ['dor de cabeça', 'cefaleia']),
    en: termList(languageLabels.en, ['headache']),
    es: termList(languageLabels.es, ['dolor de cabeza', 'cefalea']),
  })
  .openapi({
    description:
      'Terms for each language. The first is the translation used; the others are accepted variants and are also recognized in the source text. Repeated spaces collapse into one.',
  });

const builtInKey = z
  .string()
  .regex(
    new RegExp(BUILT_IN_KEY_PATTERN),
    localized({ pt: 'Informe a chave de um termo padrão.', en: 'Enter the key of a built-in entry.' }),
  )
  .max(MAX_BUILT_IN_KEY)
  .openapi({ description: 'Key of the built-in entry that was changed or disabled.', example: 'dor-de-cabeca' });

export const createGlossaryEntrySchema = registry.register(
  'CreateGlossaryEntryRequest',
  z
    .strictObject({
      builtInKey: builtInKey.optional(),
      active: z.boolean().default(true).openapi({ description: 'With `builtInKey`, `false` disables the built-in entry.' }),
      terms: termsInput.optional(),
    })
    .superRefine(({ builtInKey: key, active, terms }, context) => {
      const disables = key !== undefined && !active;
      if (disables && terms) context.addIssue({ code: 'custom', path: ['terms'], ...localized(termsNotAllowed) });
      if (!disables && !terms) context.addIssue({ code: 'custom', path: ['terms'], ...localized(termsRequired) });
    }),
);

export const updateGlossaryEntrySchema = registry.register(
  'UpdateGlossaryEntryRequest',
  z
    .strictObject({ active: z.boolean().optional(), terms: termsInput.optional() })
    .refine(
      ({ active, terms }) => active !== undefined || terms !== undefined,
      localized({ pt: 'Envie `active` ou `terms`.', en: 'Send `active` or `terms`.' }),
    ),
);

export const glossaryPageQuery = paginationQuery.extend({
  search: searchText.openapi({
    description: 'Part of a term in any language, ignoring accents and case.',
    example: 'cabeca',
  }),
  origin: z
    .enum(glossaryOrigins, localized({
      pt: 'Escolha a origem: built_in, override, custom ou orphaned.',
      en: 'Choose the origin: built_in, override, custom or orphaned.',
    }))
    .optional(),
});

const termsOutput = z.object({ pt: z.array(z.string()), en: z.array(z.string()), es: z.array(z.string()) });

export const glossaryItemSchema = registry.register(
  'GlossaryEntry',
  z.object({
    id: z.uuid().nullable().openapi({ description: 'Identifier of the administrator entry; `null` for a built-in entry with no changes.' }),
    builtInKey: z.string().nullable(),
    origin: z.enum(glossaryOrigins).openapi({
      description:
        '`built_in`: built into the code; `override`: built-in entry changed or disabled; `custom`: created by the administrator; `orphaned`: change to a built-in entry that no longer exists (ignored).',
    }),
    active: z.boolean(),
    terms: termsOutput.nullable().openapi({ description: 'Terms in use; `null` for a disabled built-in entry.' }),
    builtIn: termsOutput.nullable().openapi({ description: 'Built-in terms from the code, when there are any.' }),
    updatedAt: z.iso.datetime().nullable(),
  }),
);

export const glossaryPageSchema = paginatedSchema(glossaryItemSchema);

export type GlossaryTerms = z.infer<typeof termsOutput>;
export type CreateGlossaryEntryInput = z.infer<typeof createGlossaryEntrySchema>;
export type UpdateGlossaryEntryInput = z.infer<typeof updateGlossaryEntrySchema>;
export type GlossaryPageQuery = z.infer<typeof glossaryPageQuery>;
export type GlossaryItem = z.infer<typeof glossaryItemSchema>;
