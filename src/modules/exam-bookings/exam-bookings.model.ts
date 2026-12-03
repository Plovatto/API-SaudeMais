import '../../docs/zod-extend.js';
import { z } from 'zod';
import type { BookingStatus } from '../../database/schema/bookings.js';
import { translatedOnRead } from '../content-translations/content-translations.model.js';
import { registry } from '../../docs/registry.js';
import { uuidParam } from '../../lib/params.js';
import { boundedText } from '../../lib/text.js';
import {
  bookingActionsSchema,
  bookingEventSchema,
  attendanceConfirmedAt,
  cancellationSchema,
  instant,
  seenStartsAt,
} from '../appointments/appointments.model.js';
import { examTypeSchema, inReaderLanguage, readerExamType } from '../catalog/catalog.model.js';
import { doctorSchema, periodShape, reschedulingShape, slotSchema, withPeriodRules } from '../doctors/doctors.model.js';
import { ratingStateShape } from '../visit-ratings/visit-ratings.model.js';
import { examRequestIdField } from '../visit-records/visit-records.model.js';

const examStatuses = ['confirmed', 'cancelled', 'completed'] as const satisfies readonly BookingStatus[];

export const PUBLIC_CODE_PATTERN = /^EX-[0-9A-HJKMNP-TV-Z]{6}$/;

const offerShape = {
  unitId: uuidParam.openapi({ description: 'Chosen unit.' }),
  examTypeId: uuidParam.openapi({ description: 'Chosen exam type.' }),
};

export const examAvailabilityQuery = withPeriodRules(
  z.strictObject({ ...offerShape, ...periodShape, ...reschedulingShape }),
);

export const examAvailabilitySchema = registry.register(
  'ExamAvailability',
  z.object({
    days: z
      .array(
        z.object({
          date: z.iso.date().openapi({ description: 'Day in the São Paulo time zone.', example: '2026-11-23' }),
          slots: z
            .array(
              slotSchema.extend({
                remaining: z.int().positive().openapi({
                  description: 'Free places in the slot: the capacity minus the places (lanes) taken in the interval.',
                  example: 3,
                }),
              }),
            )
            .openapi({ description: 'Slots of the day with at least one free place, in order.' }),
        }),
      )
      .openapi({ description: 'Only the days of the period with at least one free slot, in order.' }),
  }),
);

export const bookExamSchema = registry.register(
  'BookExamRequest',
  z.strictObject({
    ...offerShape,
    startsAt: instant(
      { pt: 'Envie o startsAt de uma vaga da lista.', en: 'Send the startsAt of a slot from the list.' },
      'Start of the slot, as it came from the slot list.',
    ),
    notes: boundedText({ pt: 'O texto das observações', en: 'The notes' }, 0, 500, { multiline: true })
      .optional()
      .openapi({ description: 'Notes for the unit.', example: 'I have difficulty walking.' }),
    examRequestId: examRequestIdField,
  }),
);

export const cancelExamSchema = registry.register('CancelExamRequest', z.strictObject({ startsAt: seenStartsAt }));

export const examBookingSchema = registry.register(
  'ExamBooking',
  z.object({
    id: z.uuid(),
    status: z.enum(examStatuses).openapi({
      description: 'Exam status: starts as `confirmed` and can become `cancelled` or `completed`.',
      example: 'confirmed',
    }),
    publicCode: z
      .string()
      .regex(PUBLIC_CODE_PATTERN)
      .openapi({ description: 'Code to present at the unit.', example: 'EX-7F3K2Q' }),
    startsAt: z.iso.datetime().openapi({ example: '2026-11-23T11:00:00.000Z' }),
    endsAt: z.iso.datetime().openapi({ example: '2026-11-23T11:10:00.000Z' }),
    notes: z.string().nullable().openapi({ description: `Patient notes.${translatedOnRead}` }),
    examType: readerExamType.extend({
      preparationNotes: examTypeSchema.shape.preparationNotes.openapi({
        description: `Preparation instructions ${inReaderLanguage}.`,
      }),
    }),
    unit: doctorSchema.shape.unit,
    hasResult: z
      .boolean()
      .openapi({ description: 'Whether the exam already has a result, opened at `GET /api/patient/exam-results/{bookingId}`.' }),
    attendanceConfirmedAt,
    cancellation: cancellationSchema,
    createdAt: z.iso.datetime(),
    actions: bookingActionsSchema,
    ...ratingStateShape,
    events: z
      .array(bookingEventSchema)
      .openapi({ description: 'Exam history, from oldest to newest.' }),
  }),
);

export type ExamAvailabilityQuery = z.infer<typeof examAvailabilityQuery>;
export type ExamAvailability = z.infer<typeof examAvailabilitySchema>;
export type BookExamInput = z.infer<typeof bookExamSchema>;
export type CancelExamInput = z.infer<typeof cancelExamSchema>;
export type ExamBooking = z.infer<typeof examBookingSchema>;
