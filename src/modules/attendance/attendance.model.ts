import '../../docs/zod-extend.js';
import { z } from 'zod';
import { bookingKinds } from '../../database/schema/bookings.js';
import { registry } from '../../docs/registry.js';
import { attendanceConfirmedAt, cancelAppointmentSchema, seenStartsAt } from '../appointments/appointments.model.js';
import { readerName } from '../catalog/catalog.model.js';
import { linkToken } from '../password-reset/password-reset.model.js';

export const attendanceTokenSchema = registry.register(
  'AttendanceTokenRequest',
  z.strictObject({ token: linkToken }),
);

export const attendanceCancelSchema = registry.register(
  'AttendanceCancelRequest',
  z.strictObject({
    token: linkToken,
    reason: cancelAppointmentSchema.shape.reason.openapi({
      description: 'Cancellation reason, optional.',
      example: 'Unexpected work commitment.',
    }),
  }),
);

export const confirmOwnAttendanceSchema = registry.register(
  'ConfirmAttendanceRequest',
  z.strictObject({ startsAt: seenStartsAt }),
);

export const attendancePreviewSchema = registry.register(
  'AttendancePreview',
  z.object({
    kind: z.enum(bookingKinds).openapi({ example: 'appointment' }),
    startsAt: z.iso.datetime().openapi({ example: '2026-11-23T11:00:00.000Z' }),
    endsAt: z.iso.datetime().openapi({ example: '2026-11-23T11:30:00.000Z' }),
    doctor: z
      .object({ fullName: z.string().openapi({ example: 'Dr. Carlos Mendes' }), specialty: readerName('Cardiology') })
      .nullable()
      .openapi({ description: 'Doctor and specialty of the appointment; null for exams.' }),
    examType: z
      .object({ name: readerName('Complete blood count') })
      .nullable()
      .openapi({ description: 'Exam type; null for appointments.' }),
    unit: z.object({
      name: readerName('Central Unit'),
      address: z.string().openapi({ example: 'Rua das Flores, 123 - Centro, São Paulo - SP' }),
    }),
    attendanceConfirmedAt,
    lateCancellation: z.boolean().openapi({
      description:
        'Whether cancelling now is flagged as late, per the policy window. The client warns before cancelling.',
      example: false,
    }),
  }),
);

export const ownAttendanceSchema = registry.register(
  'OwnAttendance',
  z.object({
    attendanceConfirmedAt: z.iso.datetime().openapi({
      description: 'When the patient confirmed attendance; the first confirmation counts and repeating it changes nothing.',
      example: '2026-11-22T14:05:00.000Z',
    }),
  }),
);

export type AttendanceTokenInput = z.infer<typeof attendanceTokenSchema>;
export type AttendanceCancelInput = z.infer<typeof attendanceCancelSchema>;
export type ConfirmOwnAttendanceInput = z.infer<typeof confirmOwnAttendanceSchema>;
export type AttendancePreview = z.infer<typeof attendancePreviewSchema>;
export type OwnAttendance = z.infer<typeof ownAttendanceSchema>;
