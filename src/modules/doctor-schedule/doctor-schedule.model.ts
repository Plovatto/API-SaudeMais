import '../../docs/zod-extend.js';
import { z } from 'zod';
import { APPOINTMENT_DURATIONS } from '../../database/schema/doctor-profiles.js';
import { MAX_TIME_OFF_REASON } from '../../database/schema/doctor-schedule.js';
import { translatedOnRead } from '../content-translations/content-translations.model.js';
import { registry } from '../../docs/registry.js';
import { localized } from '../../lib/messages.js';
import { endMinute, endsAfterStart, startMinute, weekday, weekList } from '../../lib/week.js';
import { civilDay } from '../doctors/doctors.model.js';

const MAX_RANGES_PER_DAY = 12;

const rangeSchema = endsAfterStart(
  z.strictObject({
    startMin: startMinute.openapi({ description: 'Start, in minutes since 00:00.', example: 480 }),
    endMin: endMinute.openapi({
      description: 'End, in minutes since 00:00; 1440 is midnight at the end of the day.',
      example: 720,
    }),
  }),
  'startMin',
  'endMin',
  { pt: 'O fim precisa ser depois do início.', en: 'The end must be after the start.' },
);

const daySchema = z.strictObject({
  weekday,
  isActive: z.boolean().openapi({ description: 'An inactive day keeps its ranges but generates no slots.', example: true }),
  ranges: z.array(rangeSchema).max(MAX_RANGES_PER_DAY),
});

const durationChoice = z.literal(
  APPOINTMENT_DURATIONS,
  localized({ pt: 'Escolha 15, 20, 30, 45 ou 60 minutos.', en: 'Choose 15, 20, 30, 45 or 60 minutes.' }),
);

export const saveScheduleSchema = registry.register(
  'SaveDoctorScheduleRequest',
  z.strictObject({
    days: weekList(daySchema).length(7).openapi({ description: 'The 7 days of the week, each one once.' }),
    appointmentDurationMin: durationChoice.nullable().optional().openapi({
      type: ['integer', 'null'],
      enum: [...APPOINTMENT_DURATIONS, null],
      description:
        'Duration of each of the doctor\'s appointments, in minutes: 15, 20, 30, 45 or 60. `null` goes back to the specialty default duration; without the field, the current duration stays as it is.',
      example: 30,
    }),
  }),
);

export type SaveScheduleInput = z.infer<typeof saveScheduleSchema>;
export type ScheduleDay = SaveScheduleInput['days'][number];

const unitHourSchema = z.object({
  weekday,
  openMin: z.int().openapi({ example: 420 }),
  closeMin: z.int().openapi({ example: 1140 }),
});

export type UnitHour = z.infer<typeof unitHourSchema>;

const durationSchema = z.object({
  appointmentDurationMin: z.int().openapi({
    description: 'Duration of each appointment, in minutes, used for slots and new bookings.',
    example: 30,
  }),
  specialtyDurationMin: z.int().openapi({ description: 'Default duration of the doctor\'s specialty.', example: 30 }),
  isSpecialtyDefault: z.boolean().openapi({
    description: 'True when the doctor has not chosen their own duration and the specialty duration applies.',
    example: true,
  }),
});

export type Duration = z.infer<typeof durationSchema>;

export const scheduleSchema = registry.register(
  'DoctorSchedule',
  durationSchema.extend({
    days: z.array(daySchema).openapi({ description: 'The 7 days, from Sunday to Saturday, with the ranges in order.' }),
    unitHours: z
      .array(unitHourSchema)
      .openapi({ description: 'Hours of the doctor\'s unit; the ranges must fit within them. Missing days: closed.' }),
  }),
);

export type Schedule = z.infer<typeof scheduleSchema>;

const warningSchema = registry.register(
  'ScheduleWarning',
  z.object({
    appointmentId: z.uuid(),
    startsAt: z.iso.datetime().openapi({ example: '2026-11-23T12:00:00.000Z' }),
  }),
);

export type ScheduleWarning = z.infer<typeof warningSchema>;

export const savedScheduleSchema = registry.register(
  'SavedDoctorSchedule',
  scheduleSchema.extend({
    warnings: z.array(warningSchema).openapi({
      description:
        'Future appointments that ended up outside the new ranges. Nothing is cancelled: the doctor decides what to do with each one.',
    }),
  }),
);

export type SavedSchedule = z.infer<typeof savedScheduleSchema>;

const timeOffDate = civilDay.openapi({ description: 'Blocked day, in the São Paulo time zone.', example: '2026-12-24' });

export const timeOffParams = z.strictObject({ date: timeOffDate });

export const createTimeOffSchema = registry.register(
  'CreateDoctorTimeOffRequest',
  z.strictObject({
    date: timeOffDate,
    reason: z
      .string()
      .trim()
      .max(
        MAX_TIME_OFF_REASON,
        localized({
          pt: `Use no máximo ${MAX_TIME_OFF_REASON} caracteres.`,
          en: `Use at most ${MAX_TIME_OFF_REASON} characters.`,
        }),
      )
      .optional()
      .openapi({ description: 'Optional reason, visible only to the doctor.', example: 'Cardiology congress' }),
  }),
);

export type CreateTimeOffInput = z.infer<typeof createTimeOffSchema>;

export const timeOffSchema = registry.register(
  'DoctorTimeOff',
  z.object({
    date: timeOffDate,
    reason: z
      .string()
      .nullable()
      .openapi({ description: `Reason for the day off.${translatedOnRead}`, example: 'Cardiology congress' }),
  }),
);

export type TimeOff = z.infer<typeof timeOffSchema>;

export const createdTimeOffSchema = registry.register(
  'CreatedDoctorTimeOff',
  timeOffSchema.extend({
    warnings: z.array(warningSchema).openapi({
      description:
        'Pending or confirmed appointments already booked on that day. Nothing is cancelled: the doctor decides what to do with each one.',
    }),
  }),
);

export type CreatedTimeOff = z.infer<typeof createdTimeOffSchema>;
