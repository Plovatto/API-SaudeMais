import '../../docs/zod-extend.js';
import { z } from 'zod';
import { MAX_TRANSLATION_TEXT } from '../../database/schema/content-translations.js';
import { locales } from '../../database/schema/locales.js';
import { registry } from '../../docs/registry.js';
import { currentLocale } from '../../lib/locale-context.js';
import { localized, translate } from '../../lib/messages.js';
import { boundedText } from '../../lib/text.js';
import { translationLanguages } from '../../translation/index.js';
import { sameLanguages, translationInRequestLocale } from './content-translations.messages.js';

export const translatedOnRead =
  ' Vem no idioma da requisição (`Accept-Language`): texto escrito em outro idioma chega com tradução automática feita no próprio servidor (uma tradução revisada vence a automática) ou, se a tradução não estiver disponível, no original.';

export const localeSchema = z.enum(locales).openapi({ description: 'Idioma: `pt` ou `en`.', example: 'en' });

type TextFields = Record<string, z.ZodType<string | null, string | null>>;

const blankAsNull = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? null : value);

export function translationsInput<S extends TextFields>(fields: S, example: Record<string, string>) {
  const texts = z.strictObject(
    Object.fromEntries(
      Object.entries(fields).map(([key, field]) => [key, z.preprocess(blankAsNull, field.nullable()).optional()]),
    ) as {
      [K in keyof S]: z.ZodOptional<z.ZodPipe<z.ZodTransform, z.ZodNullable<S[K]>>>;
    },
  );
  return z
    .strictObject({ pt: texts.optional(), en: texts.optional() })
    .superRefine((value, ctx) => {
      const locale = currentLocale();
      if (value[locale]) ctx.addIssue({ code: 'custom', path: [locale], message: translate(translationInRequestLocale) });
    })
    .optional()
    .openapi({
      description:
        'Textos revisados em outros idiomas, por idioma. Os campos principais valem para o idioma da requisição (`Accept-Language`); aqui vão os demais, nunca o da requisição (400). Se o idioma aqui for o original do cadastro, altera o texto original. `null` ou texto em branco apaga a tradução do campo e volta a mostrar o original. Traduzir um campo cujo original está vazio responde 400.',
      example: { en: example },
    });
}

export function translationDetails<const F extends readonly [string, ...string[]]>(fields: F, example: Record<string, string>) {
  const texts = z
    .object(Object.fromEntries(fields.map((field) => [field, z.string().optional()])) as Record<F[number], z.ZodOptional<z.ZodString>>)
    .optional();
  return {
    sourceLocale: localeSchema.openapi({ description: 'Idioma em que o cadastro foi criado (texto original).', example: 'pt' }),
    translations: z.object({ pt: texts, en: texts }).openapi({
      description: 'Texto de cada campo traduzível em cada idioma disponível, incluindo o original.',
      example: { en: example },
    }),
    staleTranslations: z
      .array(z.object({ locale: localeSchema, field: z.enum(fields) }))
      .openapi({ description: 'Traduções revisadas feitas sobre um texto original que mudou depois; continuam aparecendo até serem revisadas de novo.' }),
  };
}

export const suggestTranslationSchema = registry.register(
  'SuggestTranslationRequest',
  z
    .strictObject({
      text: boundedText({ pt: 'O texto', en: 'The text' }, 1, MAX_TRANSLATION_TEXT, { multiline: true }).openapi({
        example: 'Jejum de 8 horas.',
      }),
      from: localeSchema.optional().openapi({ description: 'Idioma do texto, quando conhecido; ajuda a detecção.', example: 'pt' }),
      to: localeSchema.openapi({ description: 'Idioma da sugestão.', example: 'en' }),
    })
    .refine(({ from, to }) => from !== to, { path: ['to'], ...localized(sameLanguages) }),
);

export const translationSuggestionSchema = registry.register(
  'TranslationSuggestion',
  z.object({
    text: z.string().nullable().openapi({
      description: 'Sugestão de tradução automática, para revisar antes de salvar. `null` quando não há tradução automática disponível ou o texto já está no idioma pedido.',
      example: '8-hour fast.',
    }),
    from: z.enum(translationLanguages).nullable().openapi({ description: 'Idioma detectado no texto, ou `null` se não deu para detectar.', example: 'pt' }),
  }),
);

export type SuggestTranslationInput = z.infer<typeof suggestTranslationSchema>;
export type TranslationSuggestion = z.infer<typeof translationSuggestionSchema>;
