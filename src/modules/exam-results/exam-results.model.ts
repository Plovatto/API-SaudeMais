import '../../docs/zod-extend.js';
import { z } from 'zod';
import { resultImageTypes, resultStatuses } from '../../database/schema/exam-results.js';
import { translatedOnRead } from '../content-translations/content-translations.model.js';
import { registry } from '../../docs/registry.js';
import { paginatedSchema } from '../../lib/pagination.js';
import { uuidParam } from '../../lib/params.js';
import { readerExamType } from '../catalog/catalog.model.js';
import { doctorSchema } from '../doctors/doctors.model.js';
import { resultItemSchema } from '../lab-integration/lab-integration.model.js';

export const bookingParams = z.strictObject({ bookingId: uuidParam });

export const patientParams = z.strictObject({ patientId: uuidParam });

const itemViewSchema = resultItemSchema.extend({
  name: z.string().openapi({
    description: `Item name. Items from the analyte dictionary come with the name in the request language; the others follow the free-text rule.${translatedOnRead}`,
    example: 'Hemoglobin',
  }),
  value: z.union([z.number(), z.string()]).openapi({
    description: `Number, or text such as \`Negative\`; text values follow the free-text rule.${translatedOnRead}`,
    example: 13.8,
  }),
  referenceRange: z.string().nullable().openapi({
    description: `Reference range with the numbers and the words of a numeric range written in the request language (\`12,0 a 16,0\` and \`até 200\` in pt, \`12.0 to 16.0\` and \`up to 200\` in en); texts that are not a numeric range, such as \`Negative\`, follow the free-text rule.${translatedOnRead}`,
    example: '12.0 to 16.0',
  }),
  range: z
    .object({ low: z.number(), high: z.number() })
    .nullable()
    .openapi({
      description: 'Numeric range read from `referenceRange`; null when the reference is not a "minimum to maximum" interval.',
      example: { low: 12, high: 16 },
    }),
  about: z.string().nullable().openapi({
    description:
      'Plain-language explanation of what the item measures, in the request language; null when the item is not in the analyte dictionary.',
    example: 'Protein inside red blood cells that carries oxygen. When it is low, it can indicate anemia.',
  }),
});

const resultImageViewSchema = z.object({
  url: z.url().openapi({ description: 'Read URL of the image, valid for 5 minutes; request the result again to renew it.' }),
  contentType: z.enum(resultImageTypes).openapi({ example: 'image/png' }),
  sizeBytes: z.int().positive().openapi({ example: 48213 }),
  description: z.string().openapi({
    description: `Alternative text and caption of the image.${translatedOnRead}`,
    example: 'Demonstration illustration of a chest X-ray.',
  }),
});

const versionSchema = z.object({
  version: z.int().positive().openapi({ example: 2 }),
  status: z
    .enum(resultStatuses)
    .openapi({ description: '`final` on the first publication; `amended` on amendments.' }),
  issuedAt: z.iso.datetime().openapi({ description: 'Issued at the lab.' }),
  receivedAt: z.iso.datetime().openapi({ description: 'Received by the API.' }),
  items: z
    .array(itemViewSchema)
    .nullable()
    .openapi({ description: 'Items of the lab exam, with the flag of each value; null for an imaging exam.' }),
  report: z
    .string()
    .nullable()
    .openapi({ description: `Result report of the imaging exam; null for a lab exam.${translatedOnRead}`, example: null }),
  images: z.array(resultImageViewSchema).openapi({
    description: 'Images of the imaging exam; empty when there is no image or storage is not configured.',
  }),
});

export const examResultSchema = registry.register(
  'ExamResult',
  z.object({
    booking: z.object({
      id: z.uuid(),
      publicCode: z.string().openapi({ example: 'EX-7F3K2Q' }),
      examType: readerExamType,
      unit: doctorSchema.shape.unit,
      startsAt: z.iso.datetime().openapi({ example: '2026-11-23T11:00:00.000Z' }),
    }),
    current: versionSchema.openapi({ description: 'Current version: the one with the highest number.' }),
    previous: z.array(versionSchema).openapi({
      description: 'Previous versions, immutable, from newest to oldest; empty without an amendment.',
    }),
  }),
);

export const examResultPageSchema = registry.register('ExamResultPage', paginatedSchema(examResultSchema));

const examResultSummarySchema = registry.register(
  'ExamResultSummary',
  z.object({
    bookingId: z.uuid(),
    examType: readerExamType,
    startsAt: z.iso.datetime().openapi({ description: 'Start of the exam.', example: '2026-11-04T11:00:00.000Z' }),
    issuedAt: z.iso.datetime().openapi({ description: 'Issue time of the current version at the lab.' }),
    amended: z.boolean().openapi({ description: 'Whether the current version is an amendment.' }),
    summary: z
      .object({
        items: z.int().nonnegative().openapi({ example: 8 }),
        outOfRange: z.int().nonnegative().openapi({ description: 'Items with a flag other than `normal`.', example: 2 }),
        flagged: z
          .array(z.string())
          .openapi({ description: 'Names of the items outside the reference, in result report order.', example: ['Hematocrit', 'Leukocytes'] }),
      })
      .nullable()
      .openapi({ description: 'Count of the items of the current version; null for an imaging exam.' }),
  }),
);

export const examResultSummaryPageSchema = registry.register(
  'ExamResultSummaryPage',
  paginatedSchema(examResultSummarySchema),
);

export type ExamResult = z.infer<typeof examResultSchema>;
export type ExamResultVersion = z.infer<typeof versionSchema>;
export type ExamResultSummary = z.infer<typeof examResultSummarySchema>;
export type ResultImageView = z.infer<typeof resultImageViewSchema>;
export type ResultItemView = z.infer<typeof itemViewSchema>;
