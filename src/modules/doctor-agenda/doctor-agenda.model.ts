import '../../docs/zod-extend.js';
import { z } from 'zod';
import { countSchema, nullableRef } from '../../docs/common-schemas.js';
import { registry } from '../../docs/registry.js';
import { localized } from '../../lib/messages.js';
import { paginatedSchema, paginationQuery } from '../../lib/pagination.js';
import { searchText } from '../../lib/search.js';
import { appointmentSchema, doctorActionsSchema, person } from '../appointments/appointments.model.js';
import { civilDay, endNotBeforeStart } from '../doctors/doctors.model.js';
import { notificationSchema } from '../notifications/notifications.model.js';

export const agendaTabs = ['pending', 'confirmed', 'awaiting', 'history', 'all'] as const;

export const doctorAppointmentsQuery = paginationQuery
  .extend({
    tab: z
      .enum(agendaTabs, {
        ...localized({
          pt: 'Escolha entre a confirmar, confirmadas, aguardando registro, histórico e todas.',
          en: 'Choose one of: to confirm, confirmed, awaiting record, history or all.',
        }),
      })
      .default('pending')
      .openapi({
        description:
          'Schedule tab: to confirm (`pending`, pending requests that have not started yet), confirmed (`confirmed`, confirmed appointments that have not started yet) and awaiting record (`awaiting`, confirmed appointments that have already started), from nearest to farthest; history (`history`, everything else, including confirmed appointments that have already started and await a record), from most recent to oldest; all (`all`, in any status), from oldest to most recent.',
      }),
    from: civilDay.optional().openapi({
      description: 'Only appointments that start on this day or later, in the São Paulo time zone.',
      example: '2026-11-23',
    }),
    to: civilDay.optional().openapi({
      description:
        'Only appointments that start on this day or before, inclusive, in the São Paulo time zone. It cannot be earlier than `from`.',
      example: '2026-11-29',
    }),
    search: searchText.openapi({
      description: 'Part of the patient name, ignoring accents and letter case.',
      example: 'joao',
    }),
  })
  .refine(({ from, to }) => !from || !to || to >= from, endNotBeforeStart);

const doctorAppointmentSchema = registry.register(
  'DoctorAppointment',
  appointmentSchema
    .pick({
      id: true,
      visitType: true,
      startsAt: true,
      endsAt: true,
      notes: true,
      specialty: true,
      unit: true,
      attendanceConfirmedAt: true,
      cancellation: true,
    })
    .extend({
      status: appointmentSchema.shape.status.openapi({
        description:
          'Appointment status. A pending request whose time has arrived appears as `expired`; a `confirmed` appointment in the history has already started and awaits the doctor\'s record.',
      }),
      patient: person.extend({
        phone: z.string().nullable().openapi({
          description:
            'Patient phone number; only on pending, confirmed, completed or no-show appointments, and null on cancelled ones and those not confirmed in time.',
          example: '+5511987654321',
        }),
      }),
      actions: doctorActionsSchema,
    }),
);

const countsSchema = z
  .object({
    pending: countSchema('Requests to confirm.', 2),
    confirmed: countSchema('Confirmed appointments that have not started yet.', 5),
    awaiting: countSchema(
      'Pending records: confirmed appointments that have already started and await the doctor to complete them or record the no-show, because nothing is completed automatically; they also count in the history.',
      1,
    ),
    history: countSchema('Appointments in the history.', 12),
  })
  .openapi({ description: 'Totals of the schedule tabs, without the `from`, `to` and `search` filters.' });

export const doctorAppointmentPageSchema = registry.register(
  'DoctorAppointmentPage',
  paginatedSchema(doctorAppointmentSchema).extend({ counts: countsSchema }),
);

export const doctorHomeSchema = registry.register(
  'DoctorHome',
  z.object({
    today: z
      .object({
        date: z.iso.date().openapi({ description: 'Today in the São Paulo time zone.', example: '2026-11-20' }),
        total: countSchema('All of today\'s appointments.', 8),
        pending: countSchema('Today\'s requests still to be confirmed.', 1),
        confirmed: countSchema('Today\'s confirmed appointments that have not started yet.', 4),
        awaitingRecord: countSchema('Today\'s confirmed appointments that have already started and await a record.', 1),
        completed: countSchema('Completed today.', 1),
        noShow: countSchema('Today\'s no-shows.', 0),
        cancelled: countSchema('Cancelled today.', 1),
        expired: countSchema('Today\'s requests that were not confirmed in time.', 0),
      })
      .openapi({ description: 'Summary of today\'s appointments in the São Paulo time zone, by current status.' }),
    pending: z
      .array(doctorAppointmentSchema)
      .openapi({ description: 'The next requests to confirm, from nearest to farthest.' }),
    counts: countsSchema,
    lastNotification: nullableRef(notificationSchema).openapi({
      description: 'The most recent notice of the doctor profile, read or not.',
    }),
  }),
);

export type AgendaTab = (typeof agendaTabs)[number];
export type DoctorAppointmentsQuery = z.infer<typeof doctorAppointmentsQuery>;
export type DoctorAppointmentPage = z.infer<typeof doctorAppointmentPageSchema>;
export type DoctorHome = z.infer<typeof doctorHomeSchema>;
