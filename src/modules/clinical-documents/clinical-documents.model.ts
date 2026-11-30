import '../../docs/zod-extend.js';
import { z } from 'zod';
import {
  CERTIFICATE_DAYS,
  clinicalDocumentKinds,
  DOCUMENT_CODE_PREFIX,
  MAX_DOCUMENT_REVOKE_REASON,
  PATIENT_ADDRESS,
  PATIENT_AGE,
  patientSexes,
  PRESCRIPTION_ITEMS,
  prescriptionTypes,
  type PrescriptionPayload,
  type PrescriptionType,
} from '../../database/schema/clinical-documents.js';
import { locales } from '../../database/schema/locales.js';
import { registry } from '../../docs/registry.js';
import { localized } from '../../lib/messages.js';
import { paginatedSchema, paginationQuery } from '../../lib/pagination.js';
import { uuidParam } from '../../lib/params.js';
import { publicCodePattern } from '../../lib/public-code.js';
import { boundedText } from '../../lib/text.js';
import { signatureCheckSchema, signatureSummarySchema } from '../document-signing/document-signing.model.js';
import { maskedCpf } from '../users/user.model.js';
import { documentRules } from './clinical-documents.messages.js';

export const MAX_DOCUMENTS_PER_APPOINTMENT = 20;
export const CERTIFICATE_START_WINDOW_DAYS = 30;
export const PRESCRIPTION_VALIDITY_DAYS: Record<PrescriptionType, number | null> = {
  simple: null,
  antimicrobial: 10,
  special_control: 30,
};
export const PRESCRIPTION_COPIES: Record<PrescriptionType, number> = { simple: 1, antimicrobial: 2, special_control: 2 };

const CID_PATTERN = /^[A-Z][0-9]{2}(\.[0-9A-Z]{1,2})?$/;
const CODE_PATTERN = new RegExp(publicCodePattern(DOCUMENT_CODE_PREFIX));

const optionalText = (text: ReturnType<typeof boundedText>) =>
  text
    .nullable()
    .optional()
    .transform((value) => value ?? null);

const instant = (description: string, example: string) =>
  z.iso
    .datetime({
      offset: true,
      ...localized({ pt: 'Use data e hora no formato ISO 8601.', en: 'Use date and time in ISO 8601 format.' }),
    })
    .openapi({ description, example });

const prescriptionItem = z.strictObject({
  medication: boundedText({ pt: 'O medicamento', en: 'The medication' }, 1, 120).openapi({
    example: 'Amoxicilina 500 mg',
  }),
  dosage: boundedText({ pt: 'A posologia', en: 'The dosage' }, 1, 120).openapi({
    example: '1 cápsula de 8 em 8 horas',
  }),
  instructions: optionalText(
    boundedText({ pt: 'As orientações', en: 'The instructions' }, 1, 300, { multiline: true }),
  ).openapi({ example: 'Tomar por 7 dias, mesmo se os sintomas melhorarem.' }),
  quantity: optionalText(boundedText({ pt: 'A quantidade', en: 'The quantity' }, 1, 60)).openapi({
    example: '1 caixa com 21 cápsulas',
  }),
});

const typeFields = {
  antimicrobial: ['patientAge', 'patientSex'],
  special_control: ['patientAddress'],
  simple: [],
} as const satisfies Record<PrescriptionType, readonly string[]>;
const allTypeFields = ['patientAge', 'patientSex', 'patientAddress'] as const;

const prescriptionFields = z.strictObject({
  type: z.enum(prescriptionTypes, localized(documentRules.prescriptionType)).default('simple').openapi({
    description:
      '`simple` (receita comum), `antimicrobial` (antimicrobiano: 2 vias, validade de 10 dias, pede idade e sexo do paciente) ou `special_control` (controle especial: 2 vias, validade de 30 dias, pede o endereço do paciente e só é liberada ao paciente depois de assinada).',
    example: 'simple',
  }),
  patientAge: z
    .int(localized(documentRules.patientAge))
    .min(PATIENT_AGE.min, localized(documentRules.patientAge))
    .max(PATIENT_AGE.max, localized(documentRules.patientAge))
    .optional()
    .openapi({ description: 'Idade do paciente em anos. Só é obrigatória em `antimicrobial`.', example: 34 }),
  patientSex: z
    .enum(patientSexes, localized(documentRules.patientSex))
    .optional()
    .openapi({ description: 'Sexo do paciente. Só é obrigatório em `antimicrobial`.', example: 'female' }),
  patientAddress: boundedText({ pt: 'O endereço', en: 'The address' }, PATIENT_ADDRESS.min, PATIENT_ADDRESS.max)
    .optional()
    .openapi({
      description: 'Endereço completo do paciente. Só é obrigatório em `special_control`.',
      example: 'Rua das Flores, 120, Centro, São Paulo/SP',
    }),
  items: z
    .array(prescriptionItem)
    .min(
      PRESCRIPTION_ITEMS.min,
      localized({ pt: 'Inclua pelo menos um medicamento.', en: 'Add at least one medication.' }),
    )
    .max(
      PRESCRIPTION_ITEMS.max,
      localized({
        pt: `Inclua no máximo ${PRESCRIPTION_ITEMS.max} medicamentos.`,
        en: `Add at most ${PRESCRIPTION_ITEMS.max} medications.`,
      }),
    )
    .openapi({ description: `De ${PRESCRIPTION_ITEMS.min} a ${PRESCRIPTION_ITEMS.max} medicamentos, na ordem da receita.` }),
});

const prescriptionContent = prescriptionFields
  .superRefine((content, context) => {
    const needed: readonly string[] = typeFields[content.type];
    for (const field of allTypeFields) {
      const present = content[field] !== undefined;
      if (needed.includes(field) && !present) {
        context.addIssue({ code: 'custom', path: [field], ...localized(documentRules.typeFieldRequired) });
      }
      if (!needed.includes(field) && present) {
        context.addIssue({ code: 'custom', path: [field], ...localized(documentRules.typeFieldNotAllowed) });
      }
    }
  })
  .transform((content) => content as PrescriptionPayload);

const certificateContent = z
  .strictObject({
    startDate: z.iso.date(localized(documentRules.dateFormat)).openapi({
      description: `Primeiro dia do afastamento, no fuso de São Paulo: o dia da consulta ou até ${CERTIFICATE_START_WINDOW_DAYS} dias depois.`,
      example: '2026-11-20',
    }),
    days: z
      .int(localized({ pt: 'Informe os dias em número inteiro.', en: 'Enter the days as a whole number.' }))
      .min(
        CERTIFICATE_DAYS.min,
        localized({ pt: 'O afastamento precisa ter pelo menos 1 dia.', en: 'The leave must last at least 1 day.' }),
      )
      .max(
        CERTIFICATE_DAYS.max,
        localized({
          pt: `O afastamento pode ter no máximo ${CERTIFICATE_DAYS.max} dias.`,
          en: `The leave can last at most ${CERTIFICATE_DAYS.max} days.`,
        }),
      )
      .openapi({ description: 'Dias de afastamento, contando o primeiro.', example: 3 }),
    includeCid: z.boolean().openapi({
      description:
        'Se o paciente autorizou o CID no atestado. Sem autorização, o CID não é gravado, não aparece no PDF e não pode ser enviado.',
      example: false,
    }),
    cid: z
      .string()
      .trim()
      .toUpperCase()
      .regex(CID_PATTERN, localized(documentRules.cidFormat))
      .nullable()
      .optional()
      .transform((value) => value ?? null)
      .openapi({ description: 'Código CID-10. Obrigatório com `includeCid`; proibido sem ele.', example: 'J11' }),
    note: optionalText(boundedText({ pt: 'A observação', en: 'The note' }, 1, 500, { multiline: true })).openapi({
      example: 'Repouso domiciliar.',
    }),
  })
  .superRefine(({ includeCid, cid }, context) => {
    if (includeCid && !cid) context.addIssue({ code: 'custom', path: ['cid'], ...localized(documentRules.cidRequired) });
    if (!includeCid && cid) {
      context.addIssue({ code: 'custom', path: ['cid'], ...localized(documentRules.cidNotAllowed) });
    }
  });

const declarationContent = z
  .strictObject({
    startsAt: instant(
      'Chegada do paciente. Sem `startsAt` e `endsAt`, vale o horário da consulta.',
      '2026-11-20T12:00:00.000Z',
    ).optional(),
    endsAt: instant('Saída do paciente; depois da chegada e no mesmo dia da consulta.', '2026-11-20T12:30:00.000Z').optional(),
    note: optionalText(boundedText({ pt: 'A observação', en: 'The note' }, 1, 300, { multiline: true })).openapi({
      example: 'Acompanhado da mãe.',
    }),
  })
  .refine(({ startsAt, endsAt }) => (startsAt === undefined) === (endsAt === undefined), {
    path: ['endsAt'],
    ...localized({ pt: 'Envie o início e o fim juntos.', en: 'Send the start and the end together.' }),
  })
  .refine(({ startsAt, endsAt }) => !startsAt || !endsAt || Date.parse(endsAt) > Date.parse(startsAt), {
    path: ['endsAt'],
    ...localized(documentRules.endAfterStart),
  });

export const issueDocumentSchema = registry.register(
  'IssueClinicalDocumentRequest',
  z
    .discriminatedUnion(
      'kind',
      [
        z.strictObject({ kind: z.literal('prescription'), content: prescriptionContent }),
        z.strictObject({ kind: z.literal('certificate'), content: certificateContent }),
        z.strictObject({ kind: z.literal('attendance_declaration'), content: declarationContent }),
      ],
      localized({
        pt: 'Escolha o tipo: prescription, certificate ou attendance_declaration.',
        en: 'Choose the kind: prescription, certificate or attendance_declaration.',
      }),
    )
    .openapi({
      example: {
        kind: 'prescription',
        content: {
          items: [
            {
              medication: 'Amoxicilina 500 mg',
              dosage: '1 cápsula de 8 em 8 horas',
              instructions: 'Tomar por 7 dias.',
              quantity: '1 caixa com 21 cápsulas',
            },
          ],
        },
      },
    }),
);

export const revokeDocumentSchema = registry.register(
  'RevokeClinicalDocumentRequest',
  z.strictObject({
    reason: boundedText({ pt: 'O motivo', en: 'The reason' }, 1, MAX_DOCUMENT_REVOKE_REASON, { multiline: true }).openapi({
      description: 'Motivo da revogação, guardado como escrito e mostrado ao paciente.',
      example: 'Dose prescrita com erro de digitação.',
    }),
  }),
);

export const codeParams = z.strictObject({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(CODE_PATTERN, localized(documentRules.codeFormat))
    .openapi({ description: 'Código de verificação impresso no documento.', example: 'DOC-7F3K2Q' }),
});

export const doctorDocumentsQuery = paginationQuery;

export const patientDocumentsQuery = paginationQuery.extend({
  bookingId: uuidParam.optional().openapi({ description: 'Só os documentos desta consulta.' }),
});

const doctorSchema = z.object({
  fullName: z.string().openapi({ example: 'Dra. Helena Duarte' }),
  council: z.string().openapi({ description: 'Conselho profissional.', example: 'CRM' }),
  registryNumber: z.string().openapi({ example: '123456' }),
  registryUf: z.string().openapi({ example: 'SP' }),
});

const documentBase = {
  id: z.uuid(),
  bookingId: z.uuid(),
  verificationCode: z.string().openapi({ example: 'DOC-7F3K2Q' }),
  locale: z.enum(locales).openapi({ description: 'Idioma da tela de quem emitiu; o texto fica como foi escrito.' }),
  issuedAt: z.iso.datetime(),
  revokedAt: z.iso.datetime().nullable(),
  revokeReason: z.string().nullable().openapi({ description: 'Motivo da revogação, como o médico escreveu.' }),
  appointmentStartsAt: z.iso.datetime().openapi({ description: 'Início da consulta.' }),
  doctor: doctorSchema,
  signature: signatureSummarySchema,
};

const storedItem = z.object({
  medication: z.string(),
  dosage: z.string(),
  instructions: z.string().nullable(),
  quantity: z.string().nullable(),
});

export const clinicalDocumentSchema = registry.register(
  'ClinicalDocument',
  z.discriminatedUnion('kind', [
    z.object({
      ...documentBase,
      kind: z.literal('prescription'),
      content: z.object({
        type: z.enum(prescriptionTypes),
        items: z.array(storedItem),
        patientAge: z.int().optional(),
        patientSex: z.enum(patientSexes).optional(),
        patientAddress: z.string().optional(),
      }),
      validUntil: z.iso
        .date()
        .nullable()
        .openapi({ description: 'Último dia de validade, no fuso de São Paulo; nulo na receita simples.', example: '2026-11-29' }),
    }),
    z.object({
      ...documentBase,
      kind: z.literal('certificate'),
      content: z.object({
        startDate: z.iso.date(),
        days: z.int(),
        includeCid: z.boolean(),
        cid: z.string().nullable().openapi({ description: 'Só presente quando o paciente autorizou.' }),
        note: z.string().nullable(),
      }),
    }),
    z.object({
      ...documentBase,
      kind: z.literal('attendance_declaration'),
      content: z.object({ startsAt: z.iso.datetime(), endsAt: z.iso.datetime(), note: z.string().nullable() }),
    }),
  ]),
);

export const clinicalDocumentPageSchema = registry.register(
  'ClinicalDocumentPage',
  paginatedSchema(clinicalDocumentSchema),
);

export const documentVerificationSchema = registry.register(
  'ClinicalDocumentVerification',
  z.object({
    status: z.enum(['valid', 'revoked']).openapi({ description: 'Válido ou revogado pelo médico.', example: 'valid' }),
    kind: z.enum(clinicalDocumentKinds).openapi({ example: 'certificate' }),
    issuedOn: z.iso.date().openapi({ description: 'Dia da emissão, no fuso de São Paulo.', example: '2026-11-20' }),
    doctor: doctorSchema,
    patientCpf: maskedCpf.openapi({
      description:
        'CPF do paciente mascarado (`***.982.247-**`), para conferir com o documento apresentado sem revelar o número; nulo se o paciente não tem CPF.',
    }),
    signature: signatureCheckSchema,
  }),
);

export type IssueDocumentInput = z.infer<typeof issueDocumentSchema>;
export type ClinicalDocument = z.infer<typeof clinicalDocumentSchema>;
export type DocumentVerification = z.infer<typeof documentVerificationSchema>;
export type DoctorView = z.infer<typeof doctorSchema>;
