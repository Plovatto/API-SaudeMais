import '../../docs/zod-extend.js';
import { z } from 'zod';
import { MAX_REPORT_LENGTH, resultFlags, resultImageTypes, resultStatuses } from '../../database/schema/exam-results.js';
import { integrationScopes } from '../../database/schema/integration-clients.js';
import { registry } from '../../docs/registry.js';
import { localized } from '../../lib/messages.js';
import { paginatedSchema } from '../../lib/pagination.js';
import { boundedText } from '../../lib/text.js';
import { instant } from '../appointments/appointments.model.js';
import { examTypeSchema } from '../catalog/catalog.model.js';
import { civilDay } from '../doctors/doctors.model.js';
import { PUBLIC_CODE_PATTERN } from '../exam-bookings/exam-bookings.model.js';

const resultOutcomes = ['created', 'unchanged', 'amended'] as const;

const scopeDescription =
  'What the key can do: `lab` (`slab_` keys) publishes exam results; `signature` (`ssig_` keys) signs clinical documents as a digital signature provider.';

const examCode = z
  .string()
  .regex(
    PUBLIC_CODE_PATTERN,
    localized({ pt: 'Use o código do exame recebido na worklist.', en: 'Use the exam code received in the worklist.' }),
  )
  .openapi({ description: 'Public code of the exam.', example: 'EX-7F3K2Q' });

export const createClientSchema = registry.register(
  'CreateIntegrationClientRequest',
  z.strictObject({
    name: boundedText({ pt: 'O nome', en: 'The name' }, 2, 80).openapi({ example: 'Central Laboratory' }),
    scope: z.enum(integrationScopes).default('lab').openapi({ description: scopeDescription }),
  }),
);

export const integrationClientSchema = registry.register(
  'IntegrationClient',
  z.object({
    id: z.uuid(),
    name: z.string().openapi({ example: 'Central Laboratory' }),
    keyPrefix: z.string().openapi({
      description: 'Visible beginning of the key, to identify it without exposing the secret.',
      example: '7f3k2q9a',
    }),
    scope: z.enum(integrationScopes).openapi({ description: scopeDescription }),
    createdAt: z.iso.datetime(),
    lastUsedAt: z.iso
      .datetime()
      .nullable()
      .openapi({ description: 'Last use of the key, updated at most every 5 minutes.' }),
    revokedAt: z.iso.datetime().nullable().openapi({ description: 'When the key was revoked; null if active.' }),
  }),
);

export const createdClientSchema = registry.register(
  'CreatedIntegrationClient',
  integrationClientSchema.extend({
    apiKey: z.string().openapi({
      description:
        'Full key, for the `X-Api-Key` header. It only appears in this response; the API stores only the hash.',
      example: 'slab_7f3k2q9a_q3Zp1vQx8n0rT2bYc4dEf6gHi8jKl0mNo2pQr4sTu6v',
    }),
  }),
);

export const clientPageSchema = paginatedSchema(integrationClientSchema);

export const worklistQuery = z.strictObject({
  date: civilDay.openapi({ description: 'Day of the exams, in the São Paulo time zone.', example: '2026-11-23' }),
});

export const worklistSchema = registry.register(
  'LabWorklist',
  z.array(
    z.object({
      examCode,
      examTypeCode: examTypeSchema.shape.code,
      kind: examTypeSchema.shape.kind,
      startsAt: z.iso.datetime().openapi({ example: '2026-11-23T11:00:00.000Z' }),
    }),
  ),
);

export const resultItemSchema = z.strictObject({
  name: boundedText({ pt: 'O nome do item', en: 'The item name' }, 1, 80).openapi({ example: 'Hemoglobin' }),
  value: z
    .union([z.number(), boundedText({ pt: 'O valor', en: 'The value' }, 1, 40)])
    .openapi({ description: 'Number or text, such as `Negative`.', example: 13.8 }),
  unit: boundedText({ pt: 'A unidade', en: 'The unit' }, 1, 20).nullable().default(null).openapi({ example: 'g/dL' }),
  referenceRange: boundedText({ pt: 'A faixa de referência', en: 'The reference range' }, 1, 60)
    .nullable()
    .default(null)
    .openapi({ example: '12.0 to 16.0' }),
  flag: z.enum(resultFlags).openapi({ description: 'Flag of the value relative to the reference range. When the value is a number and the range is numeric, the server recomputes it (`low`, `high` or `normal`) and keeps `critical` only for a value outside the range.' }),
});

export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export const MAX_RESULT_IMAGES = 4;

const imageSpec = {
  contentType: z.enum(resultImageTypes).openapi({ description: 'Image type: PNG or JPEG.', example: 'image/png' }),
  sizeBytes: z
    .int(localized({ pt: 'Informe o tamanho em bytes.', en: 'Send the size in bytes.' }))
    .min(1)
    .max(MAX_IMAGE_BYTES, localized({ pt: 'Cada imagem pode ter até 2 MB.', en: 'Each image can be up to 2 MB.' }))
    .openapi({ description: 'File size in bytes, from 1 to 2 MB.', example: 48213 }),
};

export const resultImageSchema = z.strictObject({
  objectKey: boundedText({ pt: 'A chave do objeto', en: 'The object key' }, 1, 200).openapi({
    description: 'Key received from `POST /api/integrations/lab/result-images`, after uploading the file to the upload URL.',
    example: 'exam-results/EX-7F3K2Q/0198f0c0-0000-7000-8000-000000000c01.png',
  }),
  ...imageSpec,
  sha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/, localized({ pt: 'Use o SHA-256 em hexadecimal minúsculo.', en: 'Use the lowercase hex SHA-256.' }))
    .openapi({ description: 'SHA-256 of the file, in hexadecimal.', example: 'a'.repeat(64) }),
  description: boundedText({ pt: 'A descrição', en: 'The description' }, 1, 200).openapi({
    description: 'Alternative text of the image, shown to those who cannot see it.',
    example: 'Demonstration illustration of a chest X-ray.',
  }),
});

export const imageUploadRequestSchema = registry.register(
  'LabImageUploadRequest',
  z.strictObject({ examCode, ...imageSpec }),
);

export const imageUploadSchema = registry.register(
  'LabImageUpload',
  z.object({
    objectKey: z.string().openapi({ example: 'exam-results/EX-7F3K2Q/0198f0c0-0000-7000-8000-000000000c01.png' }),
    uploadUrl: z.url().openapi({ description: 'Pre-signed URL to upload the file with PUT.' }),
    headers: z
      .object({ 'Content-Type': z.enum(resultImageTypes) })
      .openapi({ description: 'Headers the PUT must send exactly as given.' }),
    expiresAt: z.iso.datetime().openapi({ example: '2026-11-23T11:10:00.000Z' }),
  }),
);

export const resultInputSchema = registry.register(
  'LabResultRequest',
  z
    .strictObject({
      externalId: boundedText({ pt: 'O externalId', en: 'The externalId' }, 1, 64).openapi({
        description: 'Identifier of the result at the lab; the same on resubmissions and amendments.',
        example: 'LAB-2026-000123',
      }),
      examCode,
      status: z.enum(resultStatuses).openapi({
        description: '`final` on the first publication; `amended` to amend content already published.',
      }),
      issuedAt: instant(
        { pt: 'Envie a data de emissão em ISO 8601.', en: 'Send the issue date in ISO 8601.' },
        'Issue time of the result at the lab.',
      ),
      items: z
        .array(resultItemSchema)
        .min(1, localized({ pt: 'Envie pelo menos um item.', en: 'Send at least one item.' }))
        .max(50, localized({ pt: 'Envie no máximo 50 itens.', en: 'Send at most 50 items.' }))
        .optional()
        .openapi({ description: 'Items of the lab exam.' }),
      report: boundedText({ pt: 'O laudo', en: 'The report' }, 1, MAX_REPORT_LENGTH, { multiline: true })
        .optional()
        .openapi({ description: 'Text result report of the imaging exam.', example: 'Liver of normal size.' }),
      images: z
        .array(resultImageSchema)
        .min(1, localized({ pt: 'Envie pelo menos uma imagem.', en: 'Send at least one image.' }))
        .max(MAX_RESULT_IMAGES, localized({ pt: 'Envie no máximo 4 imagens.', en: 'Send at most 4 images.' }))
        .optional()
        .openapi({ description: 'Images of the imaging exam, already uploaded to storage; they go along with the result report.' }),
    })
    .refine(({ items, report }) => (items === undefined) !== (report === undefined), {
      path: ['items'],
      ...localized({
        pt: 'Envie itens, no exame laboratorial, ou laudo, no exame de imagem.',
        en: 'Send items for a lab exam, or a report for an imaging exam.',
      }),
    }),
);

export const resultReceiptSchema = registry.register(
  'LabResultReceipt',
  z.object({
    examCode,
    externalId: z.string().openapi({ example: 'LAB-2026-000123' }),
    version: z.int().positive().openapi({ description: 'Current version of the result.', example: 1 }),
    outcome: z.enum(resultOutcomes).openapi({
      description:
        '`created` on the first publication, `unchanged` when the content resubmitted is the same as the current one, and `amended` when the amendment created a version.',
    }),
  }),
);

export type CreateClientInput = z.infer<typeof createClientSchema>;
export type IntegrationClient = z.infer<typeof integrationClientSchema>;
export type CreatedClient = z.infer<typeof createdClientSchema>;
export type Worklist = z.infer<typeof worklistSchema>;
export type ResultImageInput = z.infer<typeof resultImageSchema>;
export type ImageUploadRequest = z.infer<typeof imageUploadRequestSchema>;
export type ImageUpload = z.infer<typeof imageUploadSchema>;
export type ResultInput = z.infer<typeof resultInputSchema>;
export type ResultReceipt = z.infer<typeof resultReceiptSchema>;
