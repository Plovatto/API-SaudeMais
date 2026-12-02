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
    description: `Nome do item. Itens do dicionário de analitos vêm com o nome no idioma da requisição; os demais seguem a regra de texto livre.${translatedOnRead}`,
    example: 'Hemoglobina',
  }),
  referenceRange: z.string().nullable().openapi({
    description:
      'Faixa de referência com os números escritos no formato do idioma da requisição (`12,0 a 16,0` em pt, `12.0 to 16.0` em en); textos que não são faixa numérica vêm como o laboratório enviou.',
    example: '12,0 a 16,0',
  }),
  range: z
    .object({ low: z.number(), high: z.number() })
    .nullable()
    .openapi({
      description: 'Faixa numérica lida de `referenceRange`; nula quando a referência não é um intervalo "mínimo a máximo".',
      example: { low: 12, high: 16 },
    }),
  about: z.string().nullable().openapi({
    description:
      'Explicação em linguagem simples do que o item mede, no idioma da requisição; nula quando o item não está no dicionário de analitos.',
    example: 'Proteína dentro dos glóbulos vermelhos que carrega o oxigênio. Quando está baixa, pode indicar anemia.',
  }),
});

const resultImageViewSchema = z.object({
  url: z.url().openapi({ description: 'URL de leitura da imagem, válida por 5 minutos; peça o resultado de novo para renová-la.' }),
  contentType: z.enum(resultImageTypes).openapi({ example: 'image/png' }),
  sizeBytes: z.int().positive().openapi({ example: 48213 }),
  description: z.string().openapi({
    description: 'Texto alternativo da imagem.',
    example: 'Ilustração de demonstração de uma radiografia de tórax.',
  }),
});

const versionSchema = z.object({
  version: z.int().positive().openapi({ example: 2 }),
  status: z
    .enum(resultStatuses)
    .openapi({ description: '`final` na primeira publicação; `amended` nas retificações.' }),
  issuedAt: z.iso.datetime().openapi({ description: 'Emissão no laboratório.' }),
  receivedAt: z.iso.datetime().openapi({ description: 'Recebimento pela API.' }),
  items: z
    .array(itemViewSchema)
    .nullable()
    .openapi({ description: 'Itens do exame laboratorial, com o indicador de cada valor; nulo em exame de imagem.' }),
  report: z
    .string()
    .nullable()
    .openapi({ description: 'Laudo do exame de imagem; nulo em exame laboratorial.', example: null }),
  images: z.array(resultImageViewSchema).openapi({
    description: 'Imagens do exame de imagem; vazia quando não há imagem ou o armazenamento não está configurado.',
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
    current: versionSchema.openapi({ description: 'Versão atual: a de maior número.' }),
    previous: z.array(versionSchema).openapi({
      description: 'Versões anteriores, imutáveis, da mais nova para a mais antiga; vazia sem retificação.',
    }),
  }),
);

export const examResultPageSchema = registry.register('ExamResultPage', paginatedSchema(examResultSchema));

const examResultSummarySchema = registry.register(
  'ExamResultSummary',
  z.object({
    bookingId: z.uuid(),
    examType: readerExamType,
    startsAt: z.iso.datetime().openapi({ description: 'Início do exame.', example: '2026-11-04T11:00:00.000Z' }),
    issuedAt: z.iso.datetime().openapi({ description: 'Emissão da versão atual no laboratório.' }),
    amended: z.boolean().openapi({ description: 'Se a versão atual é uma retificação.' }),
    summary: z
      .object({
        items: z.int().nonnegative().openapi({ example: 8 }),
        outOfRange: z.int().nonnegative().openapi({ description: 'Itens com indicador diferente de `normal`.', example: 2 }),
        flagged: z
          .array(z.string())
          .openapi({ description: 'Nomes dos itens fora da referência, na ordem do laudo.', example: ['Hematócrito', 'Leucócitos'] }),
      })
      .nullable()
      .openapi({ description: 'Contagem dos itens da versão atual; nula em exame de imagem.' }),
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
