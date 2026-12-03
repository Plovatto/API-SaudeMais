import '../../docs/zod-extend.js';
import { z } from 'zod';
import { registry } from '../../docs/registry.js';
import { localized } from '../../lib/messages.js';
import { paginatedSchema, paginationQuery } from '../../lib/pagination.js';
import { uuidParam } from '../../lib/params.js';
import { searchText } from '../../lib/search.js';
import { DAY } from '../../lib/time.js';
import { readerName } from '../catalog/catalog.model.js';

export const MAX_AVAILABILITY_DAYS = 31;

export const doctorsQuery = paginationQuery.extend({
  specialtyId: uuidParam.optional().openapi({ description: 'Only doctors who cover this specialty, among all of theirs.' }),
  id: uuidParam.optional().openapi({ description: 'Only this doctor, for example the one from the suggested follow-up.' }),
  search: searchText.openapi({ description: 'Part of the doctor name, ignoring accents and letter case.' }),
});

export const specialtyRefSchema = z.object({
  id: z.uuid(),
  name: readerName('Nutrition'),
  council: z.string().openapi({ example: 'CRN' }),
});

export const doctorSpecialtySchema = registry.register(
  'DoctorSpecialty',
  specialtyRefSchema.extend({
    rqe: z
      .string()
      .nullable()
      .openapi({ description: 'Specialist Qualification Registry (RQE), when provided.', example: '12345' }),
  }),
);

export const doctorSchema = registry.register(
  'Doctor',
  z.object({
    id: z.uuid(),
    fullName: z.string().openapi({ example: 'Dra. Ana Ferreira' }),
    specialty: specialtyRefSchema.openapi({ description: 'Primary specialty: the first of `specialties`, that is, the first active specialty of the doctor.' }),
    specialties: z.array(doctorSpecialtySchema).openapi({
      description: 'Active specialties the doctor covers, in the defined order; the first is the primary one.',
    }),
    unit: z.object({
      id: z.uuid(),
      name: readerName('Central Unit'),
      address: z.string().openapi({ example: 'Rua das Flores, 123 - Centro, São Paulo - SP' }),
      phone: z.string().openapi({ example: '+551133334444' }),
    }),
    registry: z.object({
      number: z.string().openapi({ example: '45210' }),
      uf: z.string().openapi({ example: 'SP' }),
    }),
    seenBefore: z.boolean().openapi({
      description:
        'Whether you have already had a completed appointment with this doctor. Only then can you book a follow-up (`follow_up`) without a suggested follow-up.',
      example: true,
    }),
  }),
);

export const doctorPageSchema = registry.register('DoctorPage', paginatedSchema(doctorSchema));

export const civilDay = z.iso.date(localized({
  pt: 'Use uma data no formato AAAA-MM-DD.',
  en: 'Use a date in the YYYY-MM-DD format.',
}));

export const periodShape = {
  from: civilDay.openapi({ description: 'First day, in the São Paulo time zone.', example: '2026-11-23' }),
  to: civilDay.openapi({ description: 'Last day, inclusive.', example: '2026-11-27' }),
};

export const endNotBeforeStart = {
  path: ['to'],
  ...localized({
    pt: 'A data final precisa ser igual ou posterior à inicial.',
    en: 'The end date must be the same as or later than the start date.',
  }),
};

export function withPeriodRules<T extends z.ZodType<{ from: string; to: string }>>(
  schema: T,
  maxDays = MAX_AVAILABILITY_DAYS,
): T {
  return schema
    .refine(({ from, to }) => to >= from, endNotBeforeStart)
    .refine(({ from, to }) => Date.parse(to) - Date.parse(from) < maxDays * DAY, {
      path: ['to'],
      ...localized({
        pt: `Consulte no máximo ${maxDays} dias por vez.`,
        en: `Query at most ${maxDays} days at a time.`,
      }),
    });
}

export const reschedulingShape = {
  rescheduling: uuidParam.optional().openapi({
    description:
      'Booking of the logged-in patient that is being rescheduled: it does not occupy its own slot in the list, so the reschedule screen also offers the times it frees up. Ignored if the booking does not belong to the logged-in patient.',
  }),
};

export const availabilityQuery = withPeriodRules(z.strictObject({ ...periodShape, ...reschedulingShape }));

export const slotSchema = z.object({
  startsAt: z.iso.datetime().openapi({ example: '2026-11-23T11:00:00.000Z' }),
  endsAt: z.iso.datetime().openapi({ example: '2026-11-23T11:30:00.000Z' }),
});

export const availabilitySchema = registry.register(
  'DoctorAvailability',
  z.object({
    days: z
      .array(
        z.object({
          date: z.iso.date().openapi({ description: 'Day in the São Paulo time zone.', example: '2026-11-23' }),
          slots: z.array(slotSchema).openapi({ description: 'Free slots of the day, in order.' }),
        }),
      )
      .openapi({ description: 'Only the days of the period with at least one free slot, in order.' }),
  }),
);

export type DoctorsQuery = z.infer<typeof doctorsQuery>;
export type AvailabilityQuery = z.infer<typeof availabilityQuery>;
export type Doctor = z.infer<typeof doctorSchema>;
export type DoctorSpecialtyView = z.infer<typeof doctorSpecialtySchema>;
export type Availability = z.infer<typeof availabilitySchema>;
