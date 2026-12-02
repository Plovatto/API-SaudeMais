import '../../docs/zod-extend.js';
import { z } from 'zod';
import { bookingStatuses } from '../../database/schema/bookings.js';
import { clinicalDocumentKinds } from '../../database/schema/clinical-documents.js';
import { sexes } from '../../database/schema/users.js';
import { countSchema, nullableRef } from '../../docs/common-schemas.js';
import { registry } from '../../docs/registry.js';
import {
  appointmentSchema,
  attendanceConfirmedAt,
  cancellationSchema,
  metricFields,
  person,
} from '../appointments/appointments.model.js';
import { readerExamType, readerName } from '../catalog/catalog.model.js';
import { maskedCpf } from '../users/user.model.js';
import { freeNote, requestStatus } from '../visit-records/visit-records.model.js';
import { bloodPressureSchema, weightSchema } from '../patient-bookings/patient-bookings.model.js';

export const CARE_LINK_DAYS = 30;
export const CHART_PAGE = 10;
export const METRIC_SERIES = 12;
export const MAX_CURSOR_LENGTH = 200;

export const encounterFilters = ['all', 'mine', 'specialties'] as const;
export const examProgress = ['requested', 'scheduled', 'resulted'] as const;
export const examFilters = ['all', ...examProgress] as const;

const pageQuery = z.strictObject({
  cursor: z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/)
    .max(MAX_CURSOR_LENGTH)
    .optional()
    .openapi({
      description: 'The `nextCursor` of the previous response, to fetch the older items. Opaque value.',
      example: 'WyIyMDI2LTExLTEwVDEzOjAwOjAwLjAwMDAwMFoiLCIwMTlhOGYyZSJd',
    }),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(CHART_PAGE)
    .default(CHART_PAGE)
    .openapi({ description: `How many items per response, from 1 to ${CHART_PAGE}.`, example: CHART_PAGE }),
});

export const encountersQuery = pageQuery.extend({
  filter: z.enum(encounterFilters).default('all').openapi({
    description:
      'Which encounters: all (`all`), only the appointments with the signed-in doctor (`mine`) or only the appointments in the specialties of that doctor (`specialties`). The `mine` and `specialties` filters leave out the exams.',
    example: 'all',
  }),
});

export const examsQuery = pageQuery.extend({
  status: z.enum(examFilters).default('all').openapi({
    description:
      'Filters by stage: open request (`requested`), booked or performed without a result (`scheduled`) or with a result (`resulted`).',
    example: 'all',
  }),
});

const series = <T extends z.ZodType>(item: T, description: string) =>
  z.array(item).openapi({ description: `${description} Up to ${METRIC_SERIES} measurements, from oldest to newest.` });

export const patientSummarySchema = registry.register(
  'DoctorPatientSummary',
  z.object({
    patient: person.extend({
      age: z.int().nonnegative().nullable().openapi({
        description: 'Age in full years today, in the São Paulo time zone; null without a birth date.',
        example: 35,
      }),
      sex: z.enum(sexes).nullable().openapi({
        description: 'Clinical sex: `female`, `male` or `intersex`; null until the patient provides it.',
        example: 'female',
      }),
      cpf: maskedCpf,
      phone: z.string().nullable().openapi({ example: '+5511987654321' }),
      email: z.string().openapi({ example: 'ana.silva@email.com' }),
    }),
    counts: z
      .object({
        completed: countSchema('Appointments completed with any doctor of the clinic.', 6),
        noShow: countSchema('No-shows recorded with any doctor of the clinic.', 1),
        upcoming: countSchema('Pending or confirmed appointments that have not started yet.', 1),
        awaitingRecord: countSchema(
          'Confirmed appointments whose time has passed and that have not been completed or marked as a no-show.',
          0,
        ),
      })
      .openapi({ description: 'Totals of the appointments of the patient at the clinic.' }),
    metrics: z
      .object({
        bloodPressure: nullableRef(bloodPressureSchema).openapi({ description: 'The most recent blood pressure; null without a record.' }),
        weight: nullableRef(weightSchema).openapi({ description: 'The most recent weight; null without a record.' }),
      })
      .openapi({ description: 'The most recent measurements recorded at appointments.' }),
    series: z
      .object({
        bloodPressure: series(bloodPressureSchema, 'Blood pressures recorded at appointments, for the trend chart.'),
        weight: series(weightSchema, 'Weights recorded at appointments, for the trend chart.'),
      })
      .openapi({ description: 'Measurement series for the trend charts.' }),
  }),
);

const doctorExample = { id: '019a8f2e-7c41-7d2a-9b1e-3f5a6c7d8e9f', fullName: 'Dr. Carlos Mendes' };
const specialty = z.object({ id: z.uuid(), name: readerName('Cardiology') });
const unit = z.object({ id: z.uuid(), name: readerName('Central Unit') });
const nextCursor = z.string().nullable().openapi({
  description: 'Send it in `cursor` to fetch the next items. Null when there are no more.',
});

const resultArrival = z
  .object({
    version: z.int().positive().openapi({ example: 1 }),
    amended: z.boolean().openapi({ description: 'Whether the current version amends a previous one.', example: false }),
    receivedAt: z.iso.datetime().openapi({ description: 'When the current version arrived from the laboratory.' }),
  })
  .nullable()
  .openapi({
    description:
      'The current version of the result, without the values, which follow the rule of `GET /api/doctor/patients/{patientId}/exam-results`; null without a result.',
  });

const encounterNote = z
  .object({
    chiefComplaint: freeNote('Chief complaint.'),
    findings: freeNote('Findings.'),
    plan: freeNote('Plan.'),
    patientInstructions: freeNote('Instructions to the patient.'),
    assessment: freeNote('Assessment.'),
    edited: z.boolean().openapi({ description: 'Whether the note was edited after being saved.' }),
    updatedAt: z.iso.datetime().openapi({ description: 'Last edit of the note.' }),
  })
  .nullable()
  .openapi({ description: 'Clinical note (SOAP) recorded at the appointment; null without a record or with `restricted`.' });

const encounterExamRequest = z.object({
  id: z.uuid(),
  examType: readerExamType,
  note: freeNote('Note from the doctor.'),
  status: requestStatus,
  fulfilledExamId: z.uuid().nullable().openapi({
    description: 'The booked exam that fulfills the request; null while it is open.',
  }),
});

const encounterFollowUp = z
  .object({
    specialty,
    dueOn: z.iso.date().openapi({ description: 'Suggested deadline for the follow-up.', example: '2026-12-20' }),
    note: freeNote('Note from the doctor.'),
    status: requestStatus,
    fulfilledAppointmentId: z.uuid().nullable().openapi({
      description: 'The booked follow-up appointment; null while it is open.',
    }),
  })
  .nullable()
  .openapi({ description: 'Follow-up suggested at the appointment; null without a suggestion or with `restricted`.' });

const encounterDocument = z.object({
  id: z.uuid(),
  kind: z.enum(clinicalDocumentKinds).openapi({ example: 'prescription' }),
  issuedAt: z.iso.datetime(),
  revoked: z.boolean().openapi({ description: 'Whether the document was revoked.', example: false }),
});

const appointmentEncounter = z.object({
  kind: z.literal('appointment').openapi({ description: 'Appointment with any doctor of the clinic.' }),
  id: z.uuid().openapi({ description: 'The appointment.' }),
  at: z.iso.datetime().openapi({ description: 'Scheduled time, which orders the list.' }),
  status: z.enum(bookingStatuses).openapi({
    description: 'Status of the appointment. A pending request whose time has arrived appears as `expired`.',
    example: 'completed',
  }),
  visitType: appointmentSchema.shape.visitType,
  specialty,
  doctor: person.openapi({ example: doctorExample }),
  own: z.boolean().openapi({ description: 'Whether the appointment is with the signed-in doctor.', example: true }),
  attendanceConfirmedAt,
  cancellation: cancellationSchema.openapi({
    description: 'Cancellation details, only on appointments of the signed-in doctor; null on the others and while it has not been cancelled.',
  }),
  restricted: z.boolean().openapi({
    description:
      'True when the appointment is with another doctor and the signed-in doctor has not seen the patient in the last 30 days: the note, the exam requests and the follow-up come back empty, without revealing whether they exist.',
    example: false,
  }),
  note: encounterNote,
  examRequests: z.array(encounterExamRequest).openapi({ description: 'Exams requested at the appointment.' }),
  followUp: encounterFollowUp,
  documents: z.array(encounterDocument).openapi({
    description: 'Documents issued at the appointment, without the content; only on appointments of the signed-in doctor.',
  }),
  metrics: z
    .object({
      systolic: metricFields.systolic.nullable(),
      diastolic: metricFields.diastolic.nullable(),
      weightKg: metricFields.weightKg.nullable(),
      recordedAt: z.iso.datetime(),
    })
    .nullable()
    .openapi({ description: 'Measurements recorded when the appointment was completed; null without a record.' }),
});

const examEncounter = z.object({
  kind: z.literal('exam').openapi({ description: 'Exam booked at a unit.' }),
  id: z.uuid().openapi({ description: 'The exam.' }),
  at: z.iso.datetime().openapi({ description: 'Scheduled time, which orders the list.' }),
  status: z.enum(bookingStatuses).openapi({ example: 'completed' }),
  examType: readerExamType,
  unit,
  result: resultArrival,
});

export const encounterSchema = registry.register(
  'PatientEncounter',
  z.discriminatedUnion('kind', [appointmentEncounter, examEncounter]),
);

export const encounterPageSchema = registry.register(
  'PatientEncounterPage',
  z.object({ items: z.array(encounterSchema), nextCursor }),
);

export const chartExamSchema = registry.register(
  'PatientChartExam',
  z.object({
    id: z.uuid().openapi({ description: 'The exam request or, without a request, the booked exam.' }),
    at: z.iso.datetime().openapi({
      description: 'Moment that orders the list: when the exam was requested or, without a request, the exam time.',
    }),
    progress: z.enum(examProgress).openapi({
      description:
        'Stage: open request (`requested`, also when the exam that fulfilled it was cancelled), booked or performed without a result (`scheduled`) or with a result (`resulted`).',
      example: 'resulted',
    }),
    examType: readerExamType,
    request: z
      .object({
        appointmentId: z.uuid().openapi({ description: 'The appointment at which the exam was requested.' }),
        doctor: person.openapi({ description: 'Doctor who requested the exam.', example: doctorExample }),
        own: z.boolean().openapi({ description: 'Whether the request is from the signed-in doctor.', example: true }),
        note: freeNote('Note from the doctor.'),
      })
      .nullable()
      .openapi({ description: 'The request; null for booked exams without a request.' }),
    booking: z
      .object({
        id: z.uuid(),
        startsAt: z.iso.datetime(),
        status: z.enum(bookingStatuses).openapi({ example: 'completed' }),
        unit,
      })
      .nullable()
      .openapi({ description: 'The booked exam; null while the request is open.' }),
    result: resultArrival,
  }),
);

export const chartExamPageSchema = registry.register(
  'PatientChartExamPage',
  z.object({ items: z.array(chartExamSchema), nextCursor }),
);

export type EncounterFilter = (typeof encounterFilters)[number];
export type ExamFilter = (typeof examFilters)[number];
export type EncountersQuery = z.infer<typeof encountersQuery>;
export type ExamsQuery = z.infer<typeof examsQuery>;
export type PatientSummary = z.infer<typeof patientSummarySchema>;
export type Encounter = z.infer<typeof encounterSchema>;
export type EncounterOf<K extends Encounter['kind']> = Extract<Encounter, { kind: K }>;
export type EncounterPage = z.infer<typeof encounterPageSchema>;
export type ChartExam = z.infer<typeof chartExamSchema>;
export type ChartExamPage = z.infer<typeof chartExamPageSchema>;
