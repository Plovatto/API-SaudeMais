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
  unitId: uuidParam.openapi({ description: 'Unidade escolhida.' }),
  examTypeId: uuidParam.openapi({ description: 'Tipo de exame escolhido.' }),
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
          date: z.iso.date().openapi({ description: 'Dia no fuso de São Paulo.', example: '2026-11-23' }),
          slots: z
            .array(
              slotSchema.extend({
                remaining: z.int().positive().openapi({
                  description: 'Lugares livres na vaga: a capacidade menos os lugares (raias) ocupados no intervalo.',
                  example: 3,
                }),
              }),
            )
            .openapi({ description: 'Vagas do dia com ao menos um lugar livre, em ordem.' }),
        }),
      )
      .openapi({ description: 'Só os dias do período com ao menos uma vaga livre, em ordem.' }),
  }),
);

export const bookExamSchema = registry.register(
  'BookExamRequest',
  z.strictObject({
    ...offerShape,
    startsAt: instant(
      { pt: 'Envie o startsAt de uma vaga da lista.', en: 'Send the startsAt of a slot from the list.' },
      'Início da vaga, como veio da lista de vagas.',
    ),
    notes: boundedText({ pt: 'O texto das observações', en: 'The notes' }, 0, 500, { multiline: true })
      .optional()
      .openapi({ description: 'Observações para a unidade.', example: 'Tenho dificuldade de locomoção.' }),
    examRequestId: examRequestIdField,
  }),
);

export const cancelExamSchema = registry.register('CancelExamRequest', z.strictObject({ startsAt: seenStartsAt }));

export const examBookingSchema = registry.register(
  'ExamBooking',
  z.object({
    id: z.uuid(),
    status: z.enum(examStatuses).openapi({
      description: 'Situação do exame: nasce `confirmed` e pode ser `cancelled` ou `completed`.',
      example: 'confirmed',
    }),
    publicCode: z
      .string()
      .regex(PUBLIC_CODE_PATTERN)
      .openapi({ description: 'Código para apresentar na unidade.', example: 'EX-7F3K2Q' }),
    startsAt: z.iso.datetime().openapi({ example: '2026-11-23T11:00:00.000Z' }),
    endsAt: z.iso.datetime().openapi({ example: '2026-11-23T11:10:00.000Z' }),
    notes: z.string().nullable().openapi({ description: `Observações do paciente.${translatedOnRead}` }),
    examType: readerExamType.extend({
      preparationNotes: examTypeSchema.shape.preparationNotes.openapi({
        description: `Orientações de preparo ${inReaderLanguage}.`,
      }),
    }),
    unit: doctorSchema.shape.unit,
    hasResult: z
      .boolean()
      .openapi({ description: 'Se o exame já tem resultado, aberto em `GET /api/patient/exam-results/{bookingId}`.' }),
    attendanceConfirmedAt,
    cancellation: cancellationSchema,
    createdAt: z.iso.datetime(),
    actions: bookingActionsSchema,
    ...ratingStateShape,
    events: z
      .array(bookingEventSchema)
      .openapi({ description: 'Histórico do exame, do mais antigo para o mais novo.' }),
  }),
);

export type ExamAvailabilityQuery = z.infer<typeof examAvailabilityQuery>;
export type ExamAvailability = z.infer<typeof examAvailabilitySchema>;
export type BookExamInput = z.infer<typeof bookExamSchema>;
export type CancelExamInput = z.infer<typeof cancelExamSchema>;
export type ExamBooking = z.infer<typeof examBookingSchema>;
