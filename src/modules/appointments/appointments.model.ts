import '../../docs/zod-extend.js';
import { z } from 'zod';
import {
  bookingActorTypes,
  bookingEventTypes,
  bookingStatuses,
  cancellerRoles,
  visitTypes,
} from '../../database/schema/bookings.js';
import { nullableRef } from '../../docs/common-schemas.js';
import { translatedOnRead } from '../content-translations/content-translations.model.js';
import { registry } from '../../docs/registry.js';
import { localized, translate, type Message } from '../../lib/messages.js';
import { uuidParam } from '../../lib/params.js';
import { boundedText } from '../../lib/text.js';
import { cancelBlockedReasons, rescheduleBlockedReasons } from '../bookings/booking-policy.js';
import { doctorSchema, specialtyRefSchema } from '../doctors/doctors.model.js';
import { ratingStateShape } from '../visit-ratings/visit-ratings.model.js';
import { followUpIdField, visitRecordInput } from '../visit-records/visit-records.model.js';

export const visitType = z.enum(visitTypes, localized({
  pt: 'Escolha o tipo de consulta.',
  en: 'Choose the appointment type.',
})).openapi({
  description:
    'Appointment type: first appointment (`first_visit`), routine (`routine`), follow-up (`follow_up`) or exam review (`exam_review`).',
  example: 'first_visit',
});

export const instant = (message: Message, description: string) =>
  z.iso.datetime({ offset: true, ...localized(message) }).openapi({ description, example: '2026-11-23T11:00:00.000Z' });

export const bookAppointmentSchema = registry.register(
  'BookAppointmentRequest',
  z.strictObject({
    doctorId: uuidParam.openapi({ description: 'Chosen doctor.' }),
    specialtyId: uuidParam.openapi({ description: "Chosen specialty; it must be one of the doctor's active specialties, and it is stored on the booking." }),
    visitType,
    startsAt: instant(
      { pt: 'Envie o startsAt de uma vaga da lista.', en: 'Send the startsAt of a slot from the list.' },
      'Start of the slot, as it came from the slot list.',
    ),
    notes: boundedText({ pt: 'O texto das observações', en: 'The notes' }, 0, 500, { multiline: true })
      .optional()
      .openapi({ description: 'Notes for the doctor.', example: 'I am allergic to dipyrone.' }),
    followUpId: followUpIdField,
  }),
);

export const seenStartsAt = instant(
  { pt: 'Envie o startsAt do agendamento como ele apareceu na tela.', en: 'Send the startsAt of the booking as it appeared on screen.' },
  'Start of the booking as the client displayed it. If it has changed since then, the response is `INVALID_STATE`.',
);

const seenRequest = () => z.strictObject({ startsAt: seenStartsAt });

export const confirmAppointmentSchema = registry.register('ConfirmAppointmentRequest', seenRequest());

export const recordAppointmentSchema = registry.register('RecordAppointmentRequest', seenRequest());

const SYSTOLIC_RANGE = localized({
  pt: 'A sistólica vai de 50 a 300 mmHg.',
  en: 'Systolic pressure ranges from 50 to 300 mmHg.',
});
const DIASTOLIC_RANGE = localized({
  pt: 'A diastólica vai de 30 a 200 mmHg.',
  en: 'Diastolic pressure ranges from 30 to 200 mmHg.',
});
const WEIGHT_RANGE = localized({ pt: 'O peso vai de 1 a 500 kg.', en: 'Weight ranges from 1 to 500 kg.' });

export const metricFields = {
  systolic: z
    .int(localized({
      pt: 'Informe a sistólica em mmHg, sem casas decimais.',
      en: 'Enter the systolic pressure in mmHg, without decimals.',
    }))
    .min(50, SYSTOLIC_RANGE)
    .max(300, SYSTOLIC_RANGE)
    .openapi({ description: 'Systolic pressure, in mmHg.', example: 120 }),
  diastolic: z
    .int(localized({
      pt: 'Informe a diastólica em mmHg, sem casas decimais.',
      en: 'Enter the diastolic pressure in mmHg, without decimals.',
    }))
    .min(30, DIASTOLIC_RANGE)
    .max(200, DIASTOLIC_RANGE)
    .openapi({ description: 'Diastolic pressure, in mmHg.', example: 80 }),
  weightKg: z
    .number(localized({ pt: 'Informe o peso em kg.', en: 'Enter the weight in kg.' }))
    .min(1, WEIGHT_RANGE)
    .max(500, WEIGHT_RANGE)
    .multipleOf(
      0.01,
      localized({
        pt: 'Informe o peso com no máximo duas casas decimais.',
        en: 'Enter the weight with at most two decimal places.',
      }),
    )
    .openapi({ description: 'Weight, in kg, with up to two decimal places.', example: 72.4 }),
};

const healthMetricsInput = registry.register(
  'HealthMetricsInput',
  z
    .strictObject({
      systolic: metricFields.systolic.optional(),
      diastolic: metricFields.diastolic.optional(),
      weightKg: metricFields.weightKg.optional(),
    })
    .superRefine(({ systolic, diastolic, weightKg }, ctx) => {
      if (systolic === undefined && diastolic === undefined && weightKg === undefined) {
        ctx.addIssue({
          code: 'custom',
          message: translate({ pt: 'Informe a pressão, o peso ou os dois.', en: 'Enter the blood pressure, the weight or both.' }),
        });
      } else if (systolic === undefined && diastolic !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['systolic'],
          message: translate({ pt: 'Informe a sistólica junto com a diastólica.', en: 'Enter the systolic pressure together with the diastolic.' }),
        });
      } else if (systolic !== undefined && diastolic === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['diastolic'],
          message: translate({ pt: 'Informe a diastólica junto com a sistólica.', en: 'Enter the diastolic pressure together with the systolic.' }),
        });
      } else if (systolic !== undefined && diastolic !== undefined && systolic <= diastolic) {
        ctx.addIssue({
          code: 'custom',
          path: ['systolic'],
          message: translate({ pt: 'A sistólica precisa ser maior que a diastólica.', en: 'Systolic pressure must be greater than diastolic pressure.' }),
        });
      }
    })
    .openapi({
      description:
        'Measurements taken at the appointment: blood pressure (systolic and diastolic together, with the systolic higher), weight or both.',
    }),
);

export const completeAppointmentSchema = registry.register(
  'CompleteAppointmentRequest',
  z.strictObject({ startsAt: seenStartsAt, metrics: healthMetricsInput.optional(), record: visitRecordInput.optional() }),
);

export const cancelAppointmentSchema = registry.register(
  'CancelAppointmentRequest',
  z.strictObject({
    startsAt: seenStartsAt,
    reason: boundedText({ pt: 'O motivo', en: 'The reason' }, 0, 500, { multiline: true }).optional().openapi({
      description: 'Cancellation reason; required for the doctor.',
      example: 'Unexpected work commitment.',
    }),
  }),
);

export const rescheduleSchema = registry.register(
  'RescheduleRequest',
  z.strictObject({
    startsAt: seenStartsAt,
    newStartsAt: instant(
      { pt: 'Envie o startsAt de uma vaga da lista.', en: 'Send the startsAt of a slot from the list.' },
      'Start of the new slot, as it came from the slot list opened with `rescheduling`.',
    ),
  }),
);

export const person = z.object({ id: z.uuid(), fullName: z.string().openapi({ example: 'Ana Maria Silva' }) });

export const cancellationSchema = z
  .object({
    byRole: z.enum(cancellerRoles).openapi({
      description: 'Who cancelled: patient, doctor, administrator (deactivation) or system.',
      example: 'patient',
    }),
    reason: z
      .string()
      .nullable()
      .openapi({ description: `Reason given; required when the doctor cancels.${translatedOnRead}` }),
    late: z.boolean().openapi({ description: 'Whether the patient cancelled a confirmed appointment within the policy window.' }),
    cancelledAt: z.iso.datetime(),
  })
  .nullable()
  .openapi({ description: 'Cancellation details; null until cancelled. Only the parties see the reason.' });

export const attendanceConfirmedAt = z.iso.datetime().nullable().openapi({
  description:
    'When the patient confirmed they will attend, through the reminder link or the app; null until confirmed. Goes back to null if the booking is rescheduled or cancelled.',
  example: null,
});

export const bookingActionsSchema = registry.register(
  'BookingActions',
  z
    .object({
      canCancel: z.boolean().openapi({
        description: 'Whether the patient can still cancel: an active appointment or exam that has not started yet.',
        example: true,
      }),
      lateCancellation: z.boolean().openapi({
        description:
          'Whether cancelling now is flagged as late: a confirmed booking within the policy window. The client warns before confirming.',
        example: false,
      }),
      cancelBlockedReason: z.enum(cancelBlockedReasons).nullable().openapi({
        description:
          'Why cancelling is not possible: it has already started (`started`) or has already been closed (`closed`). Null when `canCancel` is true.',
        example: null,
      }),
      canReschedule: z.boolean().openapi({
        description:
          'Whether the patient can still reschedule: an active booking that has not started yet, outside the policy window when confirmed and with reschedules remaining.',
        example: true,
      }),
      rescheduleBlockedReason: z.enum(rescheduleBlockedReasons).nullable().openapi({
        description:
          'Why rescheduling is not possible: confirmed within the policy window (`window_closed`), no reschedules remaining (`limit`), already started (`started`) or already closed (`closed`). Null when `canReschedule` is true.',
        example: null,
      }),
      reschedulesLeft: z.int().nonnegative().openapi({
        description: 'How many more reschedules fit within the policy limit (`maxReschedules`).',
        example: 2,
      }),
      canConfirmAttendance: z.boolean().openapi({
        description:
          'Whether the patient can confirm attendance: a confirmed booking that has not started yet and whose attendance has not been confirmed yet.',
        example: true,
      }),
    })
    .openapi({ description: 'What the patient can do, computed from the booking policy.' }),
);

export const doctorActionsSchema = registry.register(
  'DoctorActions',
  z
    .object({
      canConfirm: z.boolean().openapi({
        description: 'Whether the doctor can confirm: a pending request that has not started yet.',
        example: true,
      }),
      canCancel: z.boolean().openapi({
        description: 'Whether the doctor can cancel, with a reason: a pending or confirmed appointment that has not started yet.',
        example: true,
      }),
      canComplete: z.boolean().openapi({
        description: 'Whether the doctor can complete: a confirmed appointment that has already started and awaits a record.',
        example: false,
      }),
      canNoShow: z.boolean().openapi({
        description: 'Whether the doctor can record a no-show: a confirmed appointment that has already started and awaits a record.',
        example: false,
      }),
    })
    .openapi({ description: 'What the doctor who sees the appointment can do with it.' }),
);

export const bookingEventSchema = z.object({
  type: z.enum(bookingEventTypes).openapi({ example: 'created' }),
  actorType: z.enum(bookingActorTypes).openapi({ example: 'patient' }),
  fromStatus: z.enum(bookingStatuses).nullable(),
  toStatus: z.enum(bookingStatuses).openapi({ example: 'pending' }),
  fromStartsAt: z.iso.datetime().nullable().openapi({ description: 'Previous time; only in `rescheduled`.' }),
  toStartsAt: z.iso.datetime().nullable().openapi({ description: 'New time; only in `rescheduled`.' }),
  createdAt: z.iso.datetime(),
});

const healthMetricsSchema = registry.register(
  'HealthMetrics',
  z
    .object({
      systolic: metricFields.systolic.nullable(),
      diastolic: metricFields.diastolic.nullable(),
      weightKg: metricFields.weightKg.nullable(),
      recordedAt: z.iso.datetime().openapi({ description: 'When the doctor recorded the measurements.' }),
    })
    .openapi({ description: 'Blood pressure and weight recorded when the appointment was completed; anything not measured is null.' }),
);

export const appointmentSchema = registry.register(
  'Appointment',
  z.object({
    id: z.uuid(),
    status: z.enum(bookingStatuses).openapi({
      description:
        'Appointment status. A pending request whose time has arrived appears as `expired`. A confirmed appointment whose time has arrived stays `confirmed` until the doctor completes it or records the no-show: nothing is completed automatically.',
      example: 'pending',
    }),
    visitType,
    startsAt: z.iso.datetime().openapi({ example: '2026-11-23T11:00:00.000Z' }),
    endsAt: z.iso.datetime().openapi({ example: '2026-11-23T11:30:00.000Z' }),
    notes: z
      .string()
      .nullable()
      .openapi({ description: `Patient notes; only the patient and the doctor see them.${translatedOnRead}` }),
    patientInstructions: z.string().nullable().openapi({
      description: `Doctor's instructions to the patient, recorded in the appointment progress note; null when there are none. It is the only progress note field shown here.${translatedOnRead}`,
      example: 'Drink plenty of water and avoid salt.',
    }),
    patient: person,
    doctor: person.openapi({ example: { id: '019a8f2e-7c41-7d2a-9b1e-3f5a6c7d8e9f', fullName: 'Dr. Carlos Mendes' } }),
    specialty: specialtyRefSchema,
    unit: doctorSchema.shape.unit,
    attendanceConfirmedAt,
    cancellation: cancellationSchema,
    createdAt: z.iso.datetime(),
    patientActions: nullableRef(bookingActionsSchema).openapi({
      description: 'What the patient can do, per the booking policy; null when the viewer is the doctor.',
    }),
    doctorActions: nullableRef(doctorActionsSchema).openapi({
      description: 'What the doctor who sees the appointment can do; null when the viewer is the patient.',
    }),
    metrics: nullableRef(healthMetricsSchema).openapi({
      description: 'Measurements recorded when the appointment was completed; null when nothing was recorded.',
    }),
    ...ratingStateShape,
    events: z
      .array(bookingEventSchema)
      .openapi({ description: 'Appointment history, from oldest to newest.' }),
  }),
);

export type BookAppointmentInput = z.infer<typeof bookAppointmentSchema>;
export type SeenAppointmentInput = z.infer<typeof confirmAppointmentSchema>;
export type CompleteAppointmentInput = z.infer<typeof completeAppointmentSchema>;
export type HealthMetricsInput = z.infer<typeof healthMetricsInput>;
export type CancelAppointmentInput = z.infer<typeof cancelAppointmentSchema>;
export type RescheduleInput = z.infer<typeof rescheduleSchema>;
export type Appointment = z.infer<typeof appointmentSchema>;
