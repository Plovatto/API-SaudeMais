import '../../docs/zod-extend.js';
import { z } from 'zod';
import { bookingKinds } from '../../database/schema/bookings.js';
import { closureKinds, MAX_CLOSURE_DAYS, MAX_CLOSURE_REASON } from '../../database/schema/unit-closures.js';
import { registry } from '../../docs/registry.js';
import { localized } from '../../lib/messages.js';
import { paginatedSchema, paginationQuery } from '../../lib/pagination.js';
import { uuidParam } from '../../lib/params.js';
import { boundedText } from '../../lib/text.js';
import { DAY } from '../../lib/time.js';
import { translatedOnRead } from '../content-translations/content-translations.model.js';
import { civilDay } from '../doctors/doctors.model.js';
import { holidayKeys } from './unit-closures.holidays.js';
import { closureRules } from './unit-closures.messages.js';

export const MAX_CLOSURE_UNITS = 50;
export const MAX_DOCTOR_CLOSURES = 20;
export const IMPACT_PAGE_SIZE = 10;

export const closureWhens = ['upcoming', 'past'] as const;

const day = (description: string, example: string) => civilDay.openapi({ description, example });

const distinct = (values: readonly string[]) => new Set(values).size === values.length;

const draftFields = {
  unitIds: z
    .array(uuidParam)
    .min(1, localized({ pt: 'Escolha ao menos uma unidade.', en: 'Choose at least one unit.' }))
    .max(MAX_CLOSURE_UNITS)
    .refine(distinct, localized(closureRules.repeatedUnits))
    .nullable()
    .openapi({ description: 'Closed units, without repetition; `null` closes all units.', example: null }),
  startsOn: day('First closed day, in the São Paulo time zone.', '2026-12-24'),
  endsOn: day(`Last closed day; at most ${MAX_CLOSURE_DAYS} days counting the first.`, '2026-12-25'),
};

interface Period {
  startsOn: string;
  endsOn: string;
}

const spanDays = ({ startsOn, endsOn }: Period) => (Date.parse(endsOn) - Date.parse(startsOn)) / DAY;

function checkPeriod<T extends z.ZodType<Period>>(schema: T) {
  return schema
    .refine((value) => spanDays(value) >= 0, { path: ['endsOn'], ...localized(closureRules.endBeforeStart) })
    .refine((value) => spanDays(value) < MAX_CLOSURE_DAYS, { path: ['endsOn'], ...localized(closureRules.tooLong) });
}

const cancelAffected = z
  .boolean()
  .default(true)
  .openapi({
    description:
      'Immediately cancels the pending and confirmed bookings of the units in the period, notifying patients and doctors. Defaults to `true`.',
  });

const draftExample = { unitIds: null, startsOn: '2026-12-24', endsOn: '2026-12-25' };

export const impactRequestSchema = registry.register(
  'UnitClosureImpactRequest',
  checkPeriod(
    z.strictObject({
      ...draftFields,
      page: paginationQuery.shape.page,
      pageSize: z.number().int().min(1).max(50).default(IMPACT_PAGE_SIZE),
    }),
  ).openapi({ example: { ...draftExample, page: 1, pageSize: IMPACT_PAGE_SIZE } }),
);

export const createClosureSchema = registry.register(
  'CreateUnitClosureRequest',
  checkPeriod(
    z.strictObject({
      ...draftFields,
      kind: z
        .enum(
          closureKinds,
          localized({
            pt: 'Escolha o tipo: holiday, maintenance ou other.',
            en: 'Choose the kind: holiday, maintenance or other.',
          }),
        )
        .openapi({ description: 'Kind: holiday (`holiday`), maintenance (`maintenance`) or other (`other`).' }),
      reason: boundedText({ pt: 'O motivo', en: 'The reason' }, 1, MAX_CLOSURE_REASON).openapi({
        description: 'Reason, shown to the doctor and as the cancellation reason to the patient.',
        example: 'Year-end break',
      }),
      cancelAffected,
    }),
  ).openapi({ example: { ...draftExample, kind: 'holiday', reason: 'Year-end break', cancelAffected: true } }),
);

export const closuresQuery = paginationQuery.extend({
  when: z.enum(closureWhens).default('upcoming').openapi({
    description:
      '`upcoming` (default): ongoing and future, from nearest to farthest. `past`: already ended, from most recent to oldest.',
  }),
});

export const holidaysQuery = z.strictObject({
  year: z.coerce.number().int().min(2000).max(2100).openapi({ description: 'Year: the current or the next one.', example: 2027 }),
});

export const importHolidaysSchema = registry.register(
  'ImportHolidaysRequest',
  z
    .strictObject({
      dates: z
        .array(day('Date of a national holiday.','2027-01-01'))
        .min(1, localized({ pt: 'Escolha ao menos um feriado.', en: 'Choose at least one holiday.' }))
        .max(holidayKeys.length)
        .refine(distinct, localized(closureRules.repeatedDates)),
      cancelAffected,
    })
    .openapi({ example: { dates: ['2027-01-01', '2027-04-21'], cancelAffected: true } }),
);

const unitRef = z.object({ id: z.uuid(), name: z.string().openapi({ example: 'Downtown Unit' }) });

const reasonOut = z.string().openapi({ description: `Reason.${translatedOnRead}`, example: 'Year-end break' });

export const closureSchema = registry.register(
  'UnitClosure',
  z.object({
    id: z.uuid(),
    unit: unitRef.nullable().openapi({ description: 'Closed unit; `null` when it applies to all.' }),
    startsOn: day('First closed day.', '2026-12-24'),
    endsOn: day('Last closed day.', '2026-12-25'),
    kind: z.enum(closureKinds),
    reason: reasonOut,
    createdAt: z.iso.datetime(),
    deletable: z.boolean().openapi({ description: 'Whether it has not started yet and can be deleted.' }),
  }),
);

export const closurePageSchema = registry.register('UnitClosurePage', paginatedSchema(closureSchema));

export const createdClosuresSchema = registry.register(
  'CreatedUnitClosures',
  z.object({
    items: z.array(closureSchema).openapi({ description: 'Closures of the request, including those that already existed.' }),
    cancelledBookings: z.int().openapi({ description: 'Bookings cancelled by this request.', example: 3 }),
  }),
);

export const affectedBookingSchema = registry.register(
  'UnitClosureAffectedBooking',
  z.object({
    id: z.uuid(),
    kind: z.enum(bookingKinds),
    startsAt: z.iso.datetime(),
    patientName: z.string().openapi({ example: 'Maria Souza' }),
    unit: unitRef,
    doctorName: z.string().nullable().openapi({ description: 'Doctor of the appointment; `null` for exams.' }),
    examName: z.string().nullable().openapi({ description: 'Exam; `null` for appointments.', example: null }),
  }),
);

export const impactSchema = registry.register('UnitClosureImpact', paginatedSchema(affectedBookingSchema));

export const holidaySchema = registry.register(
  'NationalHoliday',
  z.object({
    date: day('Date of the holiday.', '2027-01-01'),
    key: z.enum(holidayKeys),
    name: z.string().openapi({ description: 'Name in the request language.', example: "New Year's Day" }),
    optional: z.boolean().openapi({ description: 'Optional day off (Carnival and Corpus Christi).' }),
    registered: z.boolean().openapi({ description: 'Whether a closure of all units already exists on this day.' }),
    past: z.boolean().openapi({ description: 'Whether the date has already passed and can no longer be imported.' }),
    affectedBookings: z.int().openapi({ description: 'Active bookings on this day, across all units.' }),
  }),
);

export const holidaysSchema = registry.register(
  'NationalHolidays',
  z.object({ year: z.int().openapi({ example: 2027 }), items: z.array(holidaySchema) }),
);

export const doctorClosureSchema = registry.register(
  'DoctorUnitClosure',
  z.object({
    startsOn: day('First closed day.', '2026-12-24'),
    endsOn: day('Last closed day.', '2026-12-25'),
    kind: z.enum(closureKinds),
    reason: reasonOut,
    allUnits: z.boolean().openapi({ description: 'Whether the closure applies to all units.' }),
  }),
);

export const doctorClosuresSchema = registry.register(
  'DoctorUnitClosures',
  z.object({ items: z.array(doctorClosureSchema) }),
);

export type ImpactRequest = z.infer<typeof impactRequestSchema>;
export type CreateClosureInput = z.infer<typeof createClosureSchema>;
export type ClosuresQuery = z.infer<typeof closuresQuery>;
export type ImportHolidaysInput = z.infer<typeof importHolidaysSchema>;
export type UnitClosure = z.infer<typeof closureSchema>;
export type AffectedBooking = z.infer<typeof affectedBookingSchema>;
export type Holiday = z.infer<typeof holidaySchema>;
export type DoctorClosure = z.infer<typeof doctorClosureSchema>;
