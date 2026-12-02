import '../../docs/zod-extend.js';
import { z } from 'zod';
import { examKinds } from '../../database/schema/catalog.js';
import { diagnosisVerifications } from '../../database/schema/icd-codes.js';
import { ADDENDUM_LIMIT, MAX_ADDENDA, MAX_DIAGNOSES, NOTE_LIMITS, REQUEST_NOTE_LIMIT } from '../../database/schema/visit-records.js';
import { nullableRef } from '../../docs/common-schemas.js';
import { registry } from '../../docs/registry.js';
import { localized, translate, type Message } from '../../lib/messages.js';
import { uuidParam } from '../../lib/params.js';
import { boundedText } from '../../lib/text.js';
import { translatedOnRead } from '../content-translations/content-translations.model.js';
import { icdCodeSchema } from '../icd-codes/icd-codes.model.js';
import { noteRequired } from './visit-records.messages.js';

export const MAX_EXAM_REQUESTS = 10;
export const FOLLOW_UP_DAYS = { min: 7, max: 365 } as const;
export const EDIT_WINDOW_HOURS = 24;

const noteText = (label: Message, max: number, description: string, example: string) =>
  boundedText(label, 0, max, { multiline: true }).optional().openapi({ description, example });

const noteFields = {
  chiefComplaint: noteText(
    { pt: 'A queixa principal', en: 'The chief complaint' },
    NOTE_LIMITS.chiefComplaint,
    'Chief complaint, in the words of the doctor. Private: only doctors see it.',
    'Headache for three days.',
  ),
  findings: noteText(
    { pt: 'Os achados', en: 'The findings' },
    NOTE_LIMITS.findings,
    'Findings of the clinical examination. Private: only doctors see them.',
    'Elevated blood pressure, no other findings.',
  ),
  plan: noteText(
    { pt: 'A conduta', en: 'The plan' },
    NOTE_LIMITS.plan,
    'Plan and clinical reasoning. Private: only doctors see it.',
    'Order a complete blood count and reassess in 30 days.',
  ),
  patientInstructions: noteText(
    { pt: 'As orientações', en: 'The instructions' },
    NOTE_LIMITS.patientInstructions,
    'Instructions to the patient; the only field of the note that the patient sees.',
    'Drink plenty of water and avoid salt.',
  ),
  assessment: noteText(
    { pt: 'A avaliação', en: 'The assessment' },
    NOTE_LIMITS.assessment,
    'Assessment: hypotheses and diagnoses, the "A" of SOAP. Private: only doctors see it.',
    'Uncontrolled arterial hypertension; rule out a secondary cause.',
  ),
};

const diagnosisInput = z.strictObject({
  icdCodeId: uuidParam.openapi({ description: 'ICD-10 code from the `GET /api/icd-codes` search.' }),
  verification: z.enum(diagnosisVerifications).openapi({
    description: 'Hypothesis (`hypothesis`) or confirmed diagnosis (`confirmed`).',
    example: 'hypothesis',
  }),
  addToProblems: z.boolean().optional().openapi({
    description:
      'Whether the code is added to the patient problem list (default: yes), with the same verification. An active problem with the same code is not duplicated.',
    example: true,
  }),
});

const diagnosesField = z
  .array(diagnosisInput)
  .max(
    MAX_DIAGNOSES,
    localized({
      pt: `Informe no máximo ${MAX_DIAGNOSES} códigos CID-10.`,
      en: `Enter at most ${MAX_DIAGNOSES} ICD-10 codes.`,
    }),
  )
  .refine(
    (items) => new Set(items.map((item) => item.icdCodeId)).size === items.length,
    localized({ pt: 'Informe cada código CID-10 uma vez.', en: 'Enter each ICD-10 code only once.' }),
  )
  .optional();

const hasAnyText = (note: Record<string, unknown>) =>
  Object.values(note).some((value) => typeof value === 'string' && Boolean(value));

export const clinicalNoteInput = registry.register(
  'ClinicalNoteInput',
  z
    .strictObject({
      ...noteFields,
      diagnoses: diagnosesField.openapi({ description: `Up to ${MAX_DIAGNOSES} ICD-10 codes for the assessment.` }),
    })
    .refine(hasAnyText, localized(noteRequired))
    .openapi({ description: 'Clinical note of the appointment. Empty fields are left without text.' }),
);

export const updateClinicalNoteSchema = registry.register(
  'UpdateClinicalNoteRequest',
  z
    .strictObject({
      ...noteFields,
      diagnoses: diagnosesField.openapi({
        description: `The ICD-10 codes of the assessment, up to ${MAX_DIAGNOSES}; omitted keeps the current ones and an empty list removes them all.`,
      }),
    })
    .openapi({
      description:
        'Fields of the note to change. An omitted field stays as is; empty text clears the field. The note must keep at least one filled field.',
    }),
);

const requestNote = (description: string, example: string) =>
  boundedText({ pt: 'A observação', en: 'The note' }, 0, REQUEST_NOTE_LIMIT, { multiline: true })
    .optional()
    .openapi({ description, example });

const examRequestInput = z.strictObject({
  examTypeId: uuidParam.openapi({ description: 'Active exam type from the catalog.' }),
  note: requestNote('Note to the patient about this exam.', 'Fast for 8 hours beforehand.'),
});

const followUpInput = z.strictObject({
  inDays: z
    .int(localized({ pt: 'Informe o prazo em dias inteiros.', en: 'Enter the time frame in whole days.' }))
    .min(FOLLOW_UP_DAYS.min, localized({ pt: 'O retorno é de 7 a 365 dias.', en: 'The follow-up is 7 to 365 days away.' }))
    .max(FOLLOW_UP_DAYS.max, localized({ pt: 'O retorno é de 7 a 365 dias.', en: 'The follow-up is 7 to 365 days away.' }))
    .openapi({ description: 'In how many days, counted from completion, the patient should return.', example: 30 }),
  note: requestNote('Note to the patient about the follow-up.', 'Bring the exam results.'),
});

export const visitRecordInput = registry.register(
  'VisitRecordInput',
  z
    .strictObject({
      note: clinicalNoteInput.optional(),
      examRequests: z
        .array(examRequestInput)
        .max(
          MAX_EXAM_REQUESTS,
          localized({
            pt: `Peça no máximo ${MAX_EXAM_REQUESTS} exames por consulta.`,
            en: `Request at most ${MAX_EXAM_REQUESTS} exams per appointment.`,
          }),
        )
        .refine(
          (items) => new Set(items.map((item) => item.examTypeId)).size === items.length,
          localized({ pt: 'Peça cada tipo de exame uma vez.', en: 'Request each exam type only once.' }),
        )
        .optional()
        .openapi({ description: 'Exams requested for the patient, one per exam type.' }),
      followUp: followUpInput.optional().openapi({ description: 'Follow-up suggested to the patient.' }),
    })
    .superRefine((record, ctx) => {
      if (!record.note && !record.examRequests?.length && !record.followUp) {
        ctx.addIssue({
          code: 'custom',
          message: translate({
            pt: 'Envie a evolução, os exames ou o retorno.',
            en: 'Send the clinical note, the exams or the follow-up.',
          }),
        });
      }
    })
    .openapi({
      description:
        'Record of the visit: clinical note, exam requests and suggested follow-up, stored in the same transaction as the completion.',
    }),
);

export const requestStatuses = ['requested', 'scheduled', 'done'] as const;

export const requestStatus = z.enum(requestStatuses).openapi({
  description:
    'Status, computed from the linked booking: open (`requested`, also when the booking was cancelled, expired or was a no-show), booked (`scheduled`) or performed (`done`).',
  example: 'requested',
});

const named = z.object({ id: z.uuid(), name: z.string().openapi({ example: 'Complete blood count' }) });
const doctorRef = z.object({ id: z.uuid(), fullName: z.string().openapi({ example: 'Dr. Carlos Mendes' }) });
export const freeNote = (description: string) =>
  z.string().nullable().openapi({ description: `${description}${translatedOnRead}` });

const noteTexts = {
  chiefComplaint: freeNote('Chief complaint.'),
  findings: freeNote('Findings.'),
  plan: freeNote('Plan.'),
  patientInstructions: freeNote('Instructions to the patient.'),
  assessment: freeNote('Assessment.'),
};

const noteDiagnoses = z.array(
  z.object({
    icd: icdCodeSchema,
    verification: z.enum(diagnosisVerifications).openapi({ example: 'confirmed' }),
  }),
).openapi({ description: 'ICD-10 codes of the assessment, in the order given.' });

const noteVersionField = z.int().min(1).openapi({ description: 'Version number, starting at 1.', example: 2 });

const clinicalNoteSchema = registry.register(
  'ClinicalNote',
  z
    .object({
      ...noteTexts,
      diagnoses: noteDiagnoses,
      version: noteVersionField.openapi({ description: 'Current version of the note, starting at 1.' }),
      edited: z.boolean().openapi({ description: 'Whether the note was edited after being saved (version greater than 1).' }),
      createdAt: z.iso.datetime(),
      updatedAt: z.iso.datetime().openapi({ description: 'When the current version was saved.' }),
    })
    .openapi({ description: 'Current version of the clinical note; only doctors see the private fields.' }),
);

const noteAddendumSchema = registry.register(
  'ClinicalNoteAddendum',
  z
    .object({
      id: z.uuid(),
      author: doctorRef,
      text: freeNote('Text of the addendum.'),
      createdAt: z.iso.datetime(),
    })
    .openapi({ description: 'Addendum to the note: immutable text with author and date, added after the editing window.' }),
);

export const noteHistorySchema = registry.register(
  'ClinicalNoteHistory',
  z.object({
    versions: z
      .array(
        z.object({
          version: noteVersionField,
          author: doctorRef,
          ...noteTexts,
          diagnoses: noteDiagnoses,
          createdAt: z.iso.datetime().openapi({ description: 'When this version was saved.' }),
        }),
      )
      .openapi({ description: 'All versions of the note, from newest to oldest.' }),
    addenda: z.array(noteAddendumSchema).openapi({ description: 'Addenda, from oldest to newest.' }),
  }),
);

export const addendumInput = registry.register(
  'ClinicalNoteAddendumInput',
  z.strictObject({
    text: boundedText({ pt: 'O adendo', en: 'The addendum' }, 1, ADDENDUM_LIMIT, { multiline: true }).openapi({
      description: 'Text of the addendum. Once saved, it cannot be changed or removed.',
      example: 'The patient returned with the blood count result, with no abnormalities.',
    }),
  }),
);

const recordedExamRequest = z.object({
  id: z.uuid(),
  examType: named,
  note: freeNote('Note from the doctor.'),
  status: requestStatus,
});

const recordedFollowUp = z.object({
  dueOn: z.iso.date().openapi({ description: 'Suggested deadline for the follow-up.', example: '2026-12-20' }),
  specialty: named.openapi({ example: { id: '019a8f2e-7c41-7d2a-9b1e-3f5a6c7d8e9f', name: 'Cardiology' } }),
  note: freeNote('Note from the doctor.'),
  status: requestStatus,
});

export const visitRecordSchema = registry.register(
  'VisitRecord',
  z.object({
    note: nullableRef(clinicalNoteSchema).openapi({ description: 'Note; null when none was recorded.' }),
    addenda: z.array(noteAddendumSchema).openapi({ description: 'Addenda to the note, from oldest to newest.' }),
    examRequests: z.array(recordedExamRequest).openapi({ description: 'Exams requested at the appointment.' }),
    followUp: recordedFollowUp.nullable().openapi({ description: 'Suggested follow-up; null when there was none.' }),
    editableUntil: z.iso.datetime().nullable().openapi({
      description: `Until when the doctor who saw the patient can edit the note: ${EDIT_WINDOW_HOURS} hours after completion. Null if the appointment was not completed.`,
    }),
    canEdit: z.boolean().openapi({ description: 'Whether the viewer can edit the note now.' }),
    canAddend: z.boolean().openapi({
      description: `Whether the viewer can add an addendum now: only the doctor who saw the patient, with the note recorded, after the editing window or the version limit, up to ${MAX_ADDENDA} addenda.`,
    }),
  }),
);

export const carePlanSchema = registry.register(
  'CarePlan',
  z.object({
    examRequests: z
      .array(
        z.object({
          id: z.uuid().openapi({ description: 'Send as `examRequestId` when booking the exam.' }),
          examType: named.extend({ kind: z.enum(examKinds).openapi({ example: 'lab' }) }),
          doctor: doctorRef,
          requestedAt: z.iso.datetime().openapi({ description: 'Start of the appointment at which the exam was requested.' }),
          note: freeNote('Note from the doctor.'),
        }),
      )
      .openapi({ description: 'Exams requested and not yet booked, from newest to oldest.' }),
    followUps: z
      .array(
        z.object({
          id: z.uuid().openapi({ description: 'Send as `followUpId` when requesting the follow-up appointment.' }),
          doctor: doctorRef,
          specialty: named.openapi({ example: { id: '019a8f2e-7c41-7d2a-9b1e-3f5a6c7d8e9f', name: 'Cardiology' } }),
          dueOn: z.iso.date().openapi({ example: '2026-12-20' }),
          note: freeNote('Note from the doctor.'),
        }),
      )
      .openapi({ description: 'Suggested follow-ups not yet booked, from the nearest deadline to the furthest.' }),
  }),
);

export const examRequestIdField = uuidParam.optional().openapi({
  description: 'Open exam request that this booking fulfills; the exam type must be the one of the request.',
});

export const followUpIdField = uuidParam.optional().openapi({
  description: 'Open suggested follow-up that this appointment fulfills; requires `visitType` `follow_up` and the specialty of the follow-up.',
});

export type VisitRecordInput = z.infer<typeof visitRecordInput>;
export type ClinicalNoteInput = z.infer<typeof updateClinicalNoteSchema>;
export type VisitRecord = z.infer<typeof visitRecordSchema>;
export type NoteHistory = z.infer<typeof noteHistorySchema>;
export type AddendumInput = z.infer<typeof addendumInput>;
export type CarePlan = z.infer<typeof carePlanSchema>;
export type RequestStatus = (typeof requestStatuses)[number];
