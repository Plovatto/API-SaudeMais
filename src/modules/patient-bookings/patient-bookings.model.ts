import '../../docs/zod-extend.js';
import { z } from 'zod';
import { bookingKinds, bookingStatuses } from '../../database/schema/bookings.js';
import { nullableRef } from '../../docs/common-schemas.js';
import { translatedOnRead } from '../content-translations/content-translations.model.js';
import { registry } from '../../docs/registry.js';
import { localized } from '../../lib/messages.js';
import { paginatedSchema, paginationQuery } from '../../lib/pagination.js';
import {
  attendanceConfirmedAt,
  bookingActionsSchema,
  cancellationSchema,
  metricFields,
  person,
  visitType,
} from '../appointments/appointments.model.js';
import { readerName } from '../catalog/catalog.model.js';
import { doctorSchema, specialtyRefSchema } from '../doctors/doctors.model.js';
import { notificationSchema } from '../notifications/notifications.model.js';
import { MAX_PENDING_RATINGS, RATING_WINDOW_DAYS, ratingStateShape } from '../visit-ratings/visit-ratings.model.js';

const bookingScopes = ['upcoming', 'past'] as const;

export const patientBookingsQuery = paginationQuery.extend({
  scope: z.enum(bookingScopes, localized({
    pt: 'Escolha entre agendados e realizados.',
    en: 'Choose between upcoming and past.',
  })).default('upcoming').openapi({
    description:
      'List tab: upcoming (`upcoming`, pending and confirmed bookings that have not started yet, from nearest to farthest) or past (`past`, everything else, from most recent to oldest).',
  }),
  kind: z
    .enum(bookingKinds, localized({
      pt: 'Escolha entre consulta e exame.',
      en: 'Choose between appointment and exam.',
    }))
    .optional()
    .openapi({ description: 'Only appointments (`appointment`) or only exams (`exam`).' }),
  status: z
    .enum(bookingStatuses, localized({ pt: 'Escolha uma situação válida.', en: 'Choose a valid status.' }))
    .optional()
    .openapi({ description: 'Only bookings with this status, with `expired` already computed.' }),
});

const patientBookingSchema = registry.register(
  'PatientBooking',
  z.object({
    id: z.uuid(),
    kind: z.enum(bookingKinds).openapi({ example: 'appointment' }),
    status: z.enum(bookingStatuses).openapi({
      description:
        'Booking status. A pending request whose time has arrived appears as `expired`; a `confirmed` appointment that has already started, among the past ones, is the one awaiting the doctor\'s record.',
      example: 'confirmed',
    }),
    startsAt: z.iso.datetime().openapi({ example: '2026-11-23T11:00:00.000Z' }),
    endsAt: z.iso.datetime().openapi({ example: '2026-11-23T11:30:00.000Z' }),
    notes: z.string().nullable().openapi({ description: `Patient notes.${translatedOnRead}` }),
    visitType: visitType.nullable().openapi({ description: 'Appointment type; null for exams.' }),
    doctor: person.nullable().openapi({ description: 'Doctor of the appointment; null for exams.' }),
    specialty: specialtyRefSchema.nullable().openapi({ description: 'Specialty; null for exams.' }),
    examType: z
      .object({ id: z.uuid(), name: readerName('Complete blood count') })
      .nullable()
      .openapi({ description: 'Exam type; null for appointments.' }),
    publicCode: z
      .string()
      .nullable()
      .openapi({ description: 'Exam code to present at the unit; null for appointments.', example: null }),
    hasResult: z.boolean().openapi({
      description:
        'Whether the exam already has a result, opened at `GET /api/patient/exam-results/{bookingId}`; always false for appointments.',
    }),
    unit: doctorSchema.shape.unit,
    attendanceConfirmedAt,
    cancellation: cancellationSchema,
    actions: bookingActionsSchema,
    ...ratingStateShape,
  }),
);

const countsSchema = z
  .object({
    upcoming: z.int().nonnegative().openapi({ example: 2 }),
    past: z.int().nonnegative().openapi({ example: 7 }),
  })
  .openapi({ description: 'Totals of the upcoming and past tabs, without the filters.' });

export const patientBookingPageSchema = registry.register(
  'PatientBookingPage',
  paginatedSchema(patientBookingSchema).extend({ counts: countsSchema }),
);

const recordedAt = z.iso.datetime().openapi({ description: 'When the measurement was recorded at the appointment.' });

export const bloodPressureSchema = registry.register(
  'BloodPressureReading',
  z
    .object({ systolic: metricFields.systolic, diastolic: metricFields.diastolic, recordedAt })
    .openapi({ description: 'The most recent blood pressure recorded by the doctor when completing an appointment.' }),
);

export const weightSchema = registry.register(
  'WeightReading',
  z
    .object({ kg: metricFields.weightKg, recordedAt })
    .openapi({ description: 'The most recent weight recorded by the doctor when completing an appointment.' }),
);

export const patientHomeSchema = registry.register(
  'PatientHome',
  z.object({
    upcoming: z
      .array(patientBookingSchema)
      .openapi({ description: 'The upcoming bookings, from nearest to farthest.' }),
    counts: countsSchema,
    pendingRatings: z.array(patientBookingSchema).openapi({
      description: `Up to ${MAX_PENDING_RATINGS} appointments or exams completed in the last ${RATING_WINDOW_DAYS} days that the patient can still rate, from most recent to oldest.`,
    }),
    lastNotification: nullableRef(notificationSchema).openapi({
      description: 'The most recent notice of the patient profile, read or not.',
    }),
    metrics: z
      .object({
        bloodPressure: nullableRef(bloodPressureSchema).openapi({
          description: 'The most recent blood pressure; null until an appointment has recorded one.',
        }),
        weight: nullableRef(weightSchema).openapi({
          description: 'The most recent weight; null until an appointment has recorded one.',
        }),
      })
      .openapi({ description: 'Blood pressure and weight cards, each with the patient\'s most recent measurement.' }),
  }),
);

export type BookingScope = (typeof bookingScopes)[number];
export type PatientBookingsQuery = z.infer<typeof patientBookingsQuery>;
export type PatientBookingPage = z.infer<typeof patientBookingPageSchema>;
export type PatientHome = z.infer<typeof patientHomeSchema>;
export type PatientMetrics = PatientHome['metrics'];
