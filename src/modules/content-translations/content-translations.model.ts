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
  ' Returned in the request language (`Accept-Language`): text written in another language arrives with a machine translation made on the server itself (a reviewed translation wins over the machine one) or, if no translation is available, in the original.';

export const localeSchema = z.enum(locales).openapi({ description: 'Language: `pt` or `en`.', example: 'en' });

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
        'Reviewed texts in other languages, by language. The main fields apply to the request language (`Accept-Language`); the others go here, never the request language (400). If the language here is the catalog entry\'s original, it changes the original text. `null` or blank text erases the field\'s translation and shows the original again. Translating a field whose original is empty responds 400.',
      example: { en: example },
    });
}

export function translationDetails<const F extends readonly [string, ...string[]]>(fields: F, example: Record<string, string>) {
  const texts = z
    .object(Object.fromEntries(fields.map((field) => [field, z.string().optional()])) as Record<F[number], z.ZodOptional<z.ZodString>>)
    .optional();
  return {
    sourceLocale: localeSchema.openapi({ description: 'Language in which the catalog entry was created (original text).', example: 'pt' }),
    translations: z.object({ pt: texts, en: texts }).openapi({
      description: 'Text of each translatable field in each available language, including the original.',
      example: { en: example },
    }),
    staleTranslations: z
      .array(z.object({ locale: localeSchema, field: z.enum(fields) }))
      .openapi({ description: 'Reviewed translations made on an original text that changed afterwards; they keep showing until they are reviewed again.' }),
  };
}

export const suggestTranslationSchema = registry.register(
  'SuggestTranslationRequest',
  z
    .strictObject({
      text: boundedText({ pt: 'O texto', en: 'The text' }, 1, MAX_TRANSLATION_TEXT, { multiline: true }).openapi({
        example: 'Jejum de 8 horas.',
      }),
      from: localeSchema.optional().openapi({ description: 'Language of the text, when known; helps detection.', example: 'pt' }),
      to: localeSchema.openapi({ description: 'Language of the suggestion.', example: 'en' }),
    })
    .refine(({ from, to }) => from !== to, { path: ['to'], ...localized(sameLanguages) }),
);

export const translationSuggestionSchema = registry.register(
  'TranslationSuggestion',
  z.object({
    text: z.string().nullable().openapi({
      description: 'Machine translation suggestion, to review before saving. `null` when no machine translation is available or the text is already in the requested language.',
      example: '8-hour fast.',
    }),
    from: z.enum(translationLanguages).nullable().openapi({ description: 'Language detected in the text, or `null` if it could not be detected.', example: 'pt' }),
  }),
);

export type SuggestTranslationInput = z.infer<typeof suggestTranslationSchema>;
export type TranslationSuggestion = z.infer<typeof translationSuggestionSchema>;
