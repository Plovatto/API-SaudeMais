import '../../docs/zod-extend.js';
import { z } from 'zod';
import {
  allergyCategories,
  allergySeverities,
  CLINICAL_LIST_LIMITS,
  entrySources,
  medicationStatuses,
  problemStatuses,
  problemVerifications,
} from '../../database/schema/clinical-lists.js';
import { registry } from '../../docs/registry.js';
import { localized, type Message } from '../../lib/messages.js';
import { paginatedSchema, paginationQuery } from '../../lib/pagination.js';
import { uuidParam } from '../../lib/params.js';
import { boundedText } from '../../lib/text.js';
import { person } from '../appointments/appointments.model.js';
import { readerExamType, readerName } from '../catalog/catalog.model.js';
import { freeNote } from '../visit-records/visit-records.model.js';
import { icdCodeSchema } from '../icd-codes/icd-codes.model.js';
import { emptyUpdate } from './clinical-lists.messages.js';

export const LIST_PAGE_SIZE = 10;
export const SUMMARY_LIMIT = 100;
export const allergyStates = ['has_allergies', 'no_known_allergies', 'unknown'] as const;
export const allergyStatusInputs = ['no_known_allergies', 'unknown'] as const;

export const entryParams = z.strictObject({ patientId: uuidParam, id: uuidParam });

const text = (label: Message, min: number, max: number, description: string, example: string) =>
  boundedText(label, min, max).openapi({ description, example });

const optionalText = (label: Message, max: number, description: string, example: string) =>
  boundedText(label, 0, max)
    .optional()
    .openapi({ description: `${description} Empty text clears the field.`, example });

const civilDay = (description: string, example: string) =>
  z.iso
    .date(localized({ pt: 'Use uma data no formato AAAA-MM-DD.', en: 'Use a date in the YYYY-MM-DD format.' }))
    .openapi({ description: `${description} Cannot be after today (São Paulo time zone).`, example });

const atLeastOne = (value: Record<string, unknown>) => Object.values(value).some((field) => field !== undefined);

const allergyFields = {
  substance: text(
    { pt: 'A substância', en: 'The substance' },
    1,
    CLINICAL_LIST_LIMITS.substance,
    'Substance, food or agent.',
    'Dipyrone',
  ),
  category: z.enum(allergyCategories).openapi({ description: 'Allergy type.', example: 'medication' }),
  severity: z.enum(allergySeverities).openapi({ description: 'Reaction severity.', example: 'severe' }),
  reaction: optionalText(
    { pt: 'A reação', en: 'The reaction' },
    CLINICAL_LIST_LIMITS.reaction,
    'Observed reaction.',
    'Hives and shortness of breath.',
  ),
};

export const allergyInput = registry.register('AllergyInput', z.strictObject(allergyFields));

export const allergyUpdate = registry.register(
  'AllergyUpdate',
  z
    .strictObject({
      substance: allergyFields.substance.optional(),
      category: allergyFields.category.optional(),
      severity: allergyFields.severity.optional(),
      reaction: allergyFields.reaction,
    })
    .refine(atLeastOne, localized(emptyUpdate))
    .openapi({ description: 'Fields to change; an omitted field stays as it is.' }),
);

export const allergyStatusInput = registry.register(
  'AllergyStatusInput',
  z.strictObject({
    status: z.enum(allergyStatusInputs).openapi({
      description:
        '`no_known_allergies` records that the patient denies allergies (only with no allergies in the list); `unknown` goes back to not informed.',
      example: 'no_known_allergies',
    }),
  }),
);

const onsetOn = civilDay('Onset of the symptoms or of the diagnosis.', '2025-03-10');
const resolvedOn = civilDay('Resolution date.', '2026-11-20');

export const problemInput = registry.register(
  'ProblemInput',
  z.strictObject({
    icdCodeId: uuidParam.openapi({ description: 'ICD-10 code from `GET /api/icd-codes`.' }),
    verification: z
      .enum(problemVerifications)
      .openapi({ description: 'Diagnostic hypothesis or confirmed diagnosis.', example: 'confirmed' }),
    onsetOn: onsetOn.optional(),
    originAppointmentId: uuidParam
      .optional()
      .openapi({ description: 'Appointment of this patient with the signed-in doctor in which the problem was recorded.' }),
  }),
);

export const problemUpdate = registry.register(
  'ProblemUpdate',
  z
    .strictObject({
      verification: z.enum(problemVerifications).optional(),
      onsetOn: onsetOn.nullable().optional(),
      clinicalStatus: z.enum(problemStatuses).optional().openapi({
        description: 'Active or resolved. When resolving, `resolvedOn` is today if not sent; when reactivating, the date is cleared.',
        example: 'resolved',
      }),
      resolvedOn: resolvedOn.optional(),
    })
    .refine(atLeastOne, localized(emptyUpdate))
    .openapi({ description: 'Fields to change; an omitted field stays as it is.' }),
);

const medicationFields = {
  name: text(
    { pt: 'O nome do medicamento', en: 'The medication name' },
    1,
    CLINICAL_LIST_LIMITS.medicationName,
    'Medication name.',
    'Losartan',
  ),
  dose: optionalText({ pt: 'A dose', en: 'The dose' }, CLINICAL_LIST_LIMITS.dose, 'Dose.', '50 mg'),
  instructions: optionalText(
    { pt: 'A posologia', en: 'The instructions' },
    CLINICAL_LIST_LIMITS.instructions,
    'Frequency and way of use.',
    '1 tablet in the morning',
  ),
  startedOn: civilDay('Start of use.', '2025-06-01').optional(),
};

export const medicationInput = registry.register('MedicationInput', z.strictObject(medicationFields));

export const medicationUpdate = registry.register(
  'MedicationUpdate',
  z
    .strictObject({
      name: medicationFields.name.optional(),
      dose: medicationFields.dose,
      instructions: medicationFields.instructions,
      startedOn: civilDay('Start of use.', '2025-06-01').nullable().optional(),
      status: z.enum(medicationStatuses).optional().openapi({
        description: 'In use or stopped. When stopping, `stoppedOn` is today if not sent; when resuming use, the date is cleared.',
        example: 'stopped',
      }),
      stoppedOn: civilDay('Date it was stopped.', '2026-11-20').optional(),
    })
    .refine(atLeastOne, localized(emptyUpdate))
    .openapi({ description: 'Fields to change; an omitted field stays as it is.' }),
);

export const problemListQuery = paginationQuery.extend({
  pageSize: z.coerce.number().int().min(1).max(LIST_PAGE_SIZE).default(LIST_PAGE_SIZE),
  status: z.enum(problemStatuses).optional().openapi({ description: 'Only problems with this status.' }),
});

export const medicationListQuery = paginationQuery.extend({
  pageSize: z.coerce.number().int().min(1).max(LIST_PAGE_SIZE).default(LIST_PAGE_SIZE),
  status: z.enum(medicationStatuses).optional().openapi({ description: 'Only medications with this status.' }),
});

export const allergyListQuery = paginationQuery.extend({
  pageSize: z.coerce.number().int().min(1).max(LIST_PAGE_SIZE).default(LIST_PAGE_SIZE),
});

const doctorPerson = person.openapi({ example: { id: '019a8f2e-7c41-7d2a-9b1e-3f5a6c7d8e9f', fullName: 'Dr. Carlos Mendes' } });

const reported = {
  source: z.enum(entrySources).openapi({
    description: 'Who recorded it: the patient themselves (self-report) or a doctor.',
    example: 'patient',
  }),
  recordedBy: person.openapi({ description: 'Who recorded it.' }),
  confirmedBy: doctorPerson.nullable().openapi({
    description: 'Doctor who confirmed it; patient reports stay null until confirmed. Doctor records are created confirmed.',
  }),
  confirmedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
};

export const allergySchema = registry.register(
  'Allergy',
  z.object({
    id: z.uuid(),
    substance: z.string().openapi({ description: 'Substance.', example: 'Dipyrone' }),
    category: allergyFields.category,
    severity: allergyFields.severity,
    reaction: freeNote('Observed reaction.'),
    ...reported,
  }),
);

export const medicationSchema = registry.register(
  'Medication',
  z.object({
    id: z.uuid(),
    name: z.string().openapi({ example: 'Losartan' }),
    dose: z.string().nullable().openapi({ example: '50 mg' }),
    instructions: freeNote('Frequency and way of use.'),
    startedOn: z.iso.date().nullable(),
    status: z.enum(medicationStatuses).openapi({ example: 'in_use' }),
    stoppedOn: z.iso.date().nullable(),
    endsOn: z.iso.date().nullable().openapi({
      description: 'Last day of use set by a prescription with a treatment length; `null` for continuous use.',
      example: '2026-12-08',
    }),
    ...reported,
  }),
);

export const problemSchema = registry.register(
  'Problem',
  z.object({
    id: z.uuid(),
    icd: icdCodeSchema,
    clinicalStatus: z.enum(problemStatuses).openapi({ example: 'active' }),
    resolvedOn: z.iso.date().nullable(),
    verification: z.enum(problemVerifications).openapi({ example: 'confirmed' }),
    onsetOn: z.iso.date().nullable(),
    recordedBy: doctorPerson,
    originAppointmentId: z.uuid().nullable().openapi({ description: 'Appointment in which it was recorded.' }),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  }),
);

export const allergyStateSchema = z.enum(allergyStates).openapi({
  description:
    'Allergy status: has allergies in the list (`has_allergies`), denies allergies (`no_known_allergies`) or not informed (`unknown`), which is different from an empty list.',
  example: 'has_allergies',
});

const allergyBlock = z.object({
  state: allergyStateSchema,
  items: z.array(allergySchema).openapi({ description: 'Allergies, severe ones first.' }),
});

export const allergyPageSchema = registry.register('AllergyPage', paginatedSchema(allergySchema));
export const problemPageSchema = registry.register('ProblemPage', paginatedSchema(problemSchema));
export const medicationPageSchema = registry.register('MedicationPage', paginatedSchema(medicationSchema));
export const allergyStatusSchema = registry.register('AllergyStatus', z.object({ state: allergyStateSchema }));

const named = (example: string) => z.object({ id: z.uuid(), name: readerName(example) });

export const clinicalSummarySchema = registry.register(
  'ClinicalSummary',
  z.object({
    allergies: allergyBlock,
    problems: z
      .object({
        confirmed: z.array(problemSchema).openapi({ description: 'Confirmed active problems.' }),
        hypotheses: z.array(problemSchema).openapi({ description: 'Active diagnostic hypotheses.' }),
      })
      .openapi({ description: 'Active problems, split by verification.' }),
    medications: z.array(medicationSchema).openapi({ description: 'Medications in use.' }),
    pending: z.object({
      examRequests: z
        .array(
          z.object({
            id: z.uuid(),
            appointmentId: z.uuid(),
            examType: readerExamType,
            doctor: doctorPerson,
            requestedAt: z.iso.datetime(),
            status: z.enum(['requested', 'scheduled', 'awaiting_result']).openapi({
              description: 'Open, booked or performed and awaiting the result.',
              example: 'requested',
            }),
            note: freeNote('Doctor note.'),
          }),
        )
        .openapi({ description: 'Requested exams that do not have a result yet.' }),
      followUps: z
        .array(
          z.object({
            id: z.uuid(),
            doctor: doctorPerson,
            specialty: named('Cardiology'),
            dueOn: z.iso.date(),
            overdue: z.boolean().openapi({ description: 'Whether the due date has passed.' }),
            note: freeNote('Doctor note.'),
          }),
        )
        .openapi({ description: 'Suggested follow-ups not booked yet, nearest due date first.' }),
    }),
    lastVisit: z
      .object({
        appointmentId: z.uuid(),
        startsAt: z.iso.datetime(),
        doctor: doctorPerson,
        specialty: named('Cardiology'),
        own: z.boolean(),
        note: z
          .object({
            chiefComplaint: freeNote('Chief complaint.'),
            findings: freeNote('Findings.'),
            plan: freeNote('Plan.'),
            patientInstructions: freeNote('Patient instructions.'),
            assessment: freeNote('Assessment.'),
          })
          .nullable()
          .openapi({ description: 'Progress note; null without a record or when the doctor cannot read it.' }),
        noteHidden: z.boolean().openapi({
          description: 'Whether there is a progress note the signed-in doctor cannot read (rule of `GET /api/appointments/{id}/record`).',
        }),
      })
      .nullable()
      .openapi({ description: 'Latest completed appointment with any doctor; null if there has never been one.' }),
  }),
);

export const patientHealthSchema = registry.register(
  'PatientHealth',
  z.object({
    allergies: allergyBlock,
    problems: z.array(problemSchema).openapi({ description: 'Active problems confirmed by doctors.' }),
    medications: z.array(medicationSchema).openapi({ description: 'Medications in use.' }),
  }),
);

export type AllergyInput = z.infer<typeof allergyInput>;
export type AllergyUpdate = z.infer<typeof allergyUpdate>;
export type AllergyStatusInput = z.infer<typeof allergyStatusInput>;
export type ProblemInput = z.infer<typeof problemInput>;
export type ProblemUpdate = z.infer<typeof problemUpdate>;
export type MedicationInput = z.infer<typeof medicationInput>;
export type MedicationUpdate = z.infer<typeof medicationUpdate>;
export type ProblemListQuery = z.infer<typeof problemListQuery>;
export type MedicationListQuery = z.infer<typeof medicationListQuery>;
export type AllergyListQuery = z.infer<typeof allergyListQuery>;
export type Allergy = z.infer<typeof allergySchema>;
export type Medication = z.infer<typeof medicationSchema>;
export type Problem = z.infer<typeof problemSchema>;
export type AllergyState = (typeof allergyStates)[number];
export type ClinicalSummary = z.infer<typeof clinicalSummarySchema>;
export type PatientHealth = z.infer<typeof patientHealthSchema>;
