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
  PRESCRIPTION_ITEM_DAYS,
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
import { translatedOnRead } from '../content-translations/content-translations.model.js';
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
    example: 'Amoxicillin 500 mg',
  }),
  dosage: boundedText({ pt: 'A posologia', en: 'The dosage' }, 1, 120).openapi({
    example: '1 capsule every 8 hours',
  }),
  instructions: optionalText(
    boundedText({ pt: 'As orientações', en: 'The instructions' }, 1, 300, { multiline: true }),
  ).openapi({ example: 'Take for 7 days, even if the symptoms improve.' }),
  quantity: optionalText(boundedText({ pt: 'A quantidade', en: 'The quantity' }, 1, 60)).openapi({
    example: '1 box with 21 capsules',
  }),
  days: z
    .int(localized(documentRules.itemDays))
    .min(PRESCRIPTION_ITEM_DAYS.min, localized(documentRules.itemDays))
    .max(PRESCRIPTION_ITEM_DAYS.max, localized(documentRules.itemDays))
    .optional()
    .openapi({
      description:
        "Treatment length in days, counted from the issue day. Leave it out for continuous use. Sets the end date in the patient's medication list.",
      example: 7,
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
      '`simple` (regular prescription), `antimicrobial` (antimicrobial: 2 copies, 10-day validity, requires the patient age and sex) or `special_control` (special control: 2 copies, 30-day validity, requires the patient address and is only released to the patient after it is signed).',
    example: 'simple',
  }),
  patientAge: z
    .int(localized(documentRules.patientAge))
    .min(PATIENT_AGE.min, localized(documentRules.patientAge))
    .max(PATIENT_AGE.max, localized(documentRules.patientAge))
    .optional()
    .openapi({ description: 'Patient age in years. Only required for `antimicrobial`.', example: 34 }),
  patientSex: z
    .enum(patientSexes, localized(documentRules.patientSex))
    .optional()
    .openapi({ description: 'Patient sex. Only required for `antimicrobial`.', example: 'female' }),
  patientAddress: boundedText({ pt: 'O endereço', en: 'The address' }, PATIENT_ADDRESS.min, PATIENT_ADDRESS.max)
    .optional()
    .openapi({
      description: 'Full patient address. Only required for `special_control`.',
      example: '120 Flower Street, Downtown, São Paulo/SP',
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
    .openapi({ description: `From ${PRESCRIPTION_ITEMS.min} to ${PRESCRIPTION_ITEMS.max} medications, in prescription order.` }),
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
      description: `First day of the leave, in São Paulo time zone: the appointment day or up to ${CERTIFICATE_START_WINDOW_DAYS} days after it.`,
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
      .openapi({ description: 'Days of leave, counting the first.', example: 3 }),
    includeCid: z.boolean().openapi({
      description:
        'Whether the patient authorized the ICD code on the certificate. Without authorization, the ICD code is not stored, does not appear in the PDF and cannot be sent.',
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
      .openapi({ description: 'ICD-10 code. Required with `includeCid`; not allowed without it.', example: 'J11' }),
    note: optionalText(boundedText({ pt: 'A observação', en: 'The note' }, 1, 500, { multiline: true })).openapi({
      example: 'Rest at home.',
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
      'Patient arrival. Without `startsAt` and `endsAt`, the appointment time is used.',
      '2026-11-20T12:00:00.000Z',
    ).optional(),
    endsAt: instant('Patient departure; after the arrival and on the same day as the appointment.', '2026-11-20T12:30:00.000Z').optional(),
    note: optionalText(boundedText({ pt: 'A observação', en: 'The note' }, 1, 300, { multiline: true })).openapi({
      example: 'Accompanied by the mother.',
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
              medication: 'Amoxicillin 500 mg',
              dosage: '1 capsule every 8 hours',
              instructions: 'Take for 7 days.',
              quantity: '1 box with 21 capsules',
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
      description: 'Reason for the revocation, stored as written and shown to the patient in the patient language.',
      example: 'Dose prescribed with a typing error.',
    }),
  }),
);

export const codeParams = z.strictObject({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(CODE_PATTERN, localized(documentRules.codeFormat))
    .openapi({ description: 'Verification code printed on the document.', example: 'DOC-7F3K2Q' }),
});

export const doctorDocumentsQuery = paginationQuery;

export const patientDocumentsQuery = paginationQuery.extend({
  bookingId: uuidParam.optional().openapi({ description: 'Only the documents of this appointment.' }),
});

const doctorSchema = z.object({
  fullName: z.string().openapi({ example: 'Dr. Helena Duarte' }),
  council: z.string().openapi({ description: 'Professional council.', example: 'CRM' }),
  registryNumber: z.string().openapi({ example: '123456' }),
  registryUf: z.string().openapi({ example: 'SP' }),
});

const documentBase = {
  id: z.uuid(),
  bookingId: z.uuid(),
  verificationCode: z.string().openapi({ example: 'DOC-7F3K2Q' }),
  locale: z.enum(locales).openapi({
    description:
      'Interface language of the issuer. The stored text, the signature and the verification keep what the doctor wrote; responses and PDFs show the free text in the reader language.',
  }),
  issuedAt: z.iso.datetime(),
  revokedAt: z.iso.datetime().nullable(),
  revokeReason: z.string().nullable().openapi({ description: `Reason for the revocation written by the doctor.${translatedOnRead}` }),
  appointmentStartsAt: z.iso.datetime().openapi({ description: 'Appointment start.' }),
  doctor: doctorSchema,
  signature: signatureSummarySchema,
};

const writtenText = (description: string) => z.string().openapi({ description: `${description}${translatedOnRead}` });

const storedItem = z.object({
  medication: writtenText('Medication as prescribed.'),
  dosage: writtenText('Dosage.'),
  instructions: writtenText('Instructions.').nullable(),
  quantity: writtenText('Quantity.').nullable(),
  days: z.int().optional(),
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
        .openapi({ description: 'Last day of validity, in São Paulo time zone; null for a simple prescription.', example: '2026-11-29' }),
    }),
    z.object({
      ...documentBase,
      kind: z.literal('certificate'),
      content: z.object({
        startDate: z.iso.date(),
        days: z.int(),
        includeCid: z.boolean(),
        cid: z.string().nullable().openapi({ description: 'Only present when the patient authorized it.' }),
        note: writtenText('Doctor note.').nullable(),
      }),
    }),
    z.object({
      ...documentBase,
      kind: z.literal('attendance_declaration'),
      content: z.object({ startsAt: z.iso.datetime(), endsAt: z.iso.datetime(), note: writtenText('Doctor note.').nullable() }),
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
    status: z.enum(['valid', 'revoked']).openapi({ description: 'Valid or revoked by the doctor.', example: 'valid' }),
    kind: z.enum(clinicalDocumentKinds).openapi({ example: 'certificate' }),
    issuedOn: z.iso.date().openapi({ description: 'Issue day, in São Paulo time zone.', example: '2026-11-20' }),
    doctor: doctorSchema,
    patientCpf: maskedCpf.openapi({
      description:
        'Masked patient CPF (`***.982.247-**`), to check against the presented document without revealing the number; null if the patient has no CPF.',
    }),
    signature: signatureCheckSchema,
  }),
);

export type IssueDocumentInput = z.infer<typeof issueDocumentSchema>;
export type ClinicalDocument = z.infer<typeof clinicalDocumentSchema>;
export type DocumentVerification = z.infer<typeof documentVerificationSchema>;
export type DoctorView = z.infer<typeof doctorSchema>;
