import '../../docs/zod-extend.js';
import { z } from 'zod';
import { countSchema } from '../../docs/common-schemas.js';
import { registry } from '../../docs/registry.js';
import { localized } from '../../lib/messages.js';

export const insightPeriods = ['7', '30', '90'] as const;

export const insightsQuery = z.strictObject({
  days: z
    .enum(insightPeriods, localized({ pt: 'Escolha 7, 30 ou 90 dias.', en: 'Choose 7, 30 or 90 days.' }))
    .default('30')
    .openapi({ description: 'Length of the period in days, ending yesterday in the São Paulo time zone.', example: '30' }),
});

const rate = (description: string, example: number | null) =>
  z.number().min(0).max(1).nullable().openapi({ description: `${description} From 0 to 1; null without a base.`, example });

const countsShape = {
  total: countSchema('Appointments starting in the period, minus requests not confirmed in time.', 40),
  completed: countSchema('Completed appointments.', 31),
  noShow: countSchema('Recorded no-shows.', 3),
  awaitingRecord: countSchema(
    'Confirmed appointments that have already passed and still await the doctor to complete them or record the no-show; they do not count as attended or enter the rates.',
    1,
  ),
  cancelled: countSchema('Appointments cancelled by anyone.', 6),
  booked: countSchema('Occupied slots: appointments that are not cancelled or expired.', 34),
  offered: countSchema(
    'Slots offered by the current weekly schedule, excluding days off and respecting the unit hours.',
    48,
  ),
  medianConfirmHours: z.number().nonnegative().nullable().openapi({
    description: 'Median, in hours, between the request and the confirmation of appointments; null without confirmations.',
    example: 5.5,
  }),
  newPatients: countSchema('Patients whose first completed appointment with the doctor fell in the period.', 9),
  returningPatients: countSchema('Patients with a completed appointment in the period who had been seen before.', 20),
};

const totalsSchema = z
  .object({
    ...countsShape,
    cancelledByPatient: countSchema('Cancelled by the patient.', 4),
    cancelledByDoctor: countSchema('Cancelled by the doctor.', 2),
    noShowRate: rate('No-shows over completed plus no-shows.', 0.088),
    cancellationRate: rate('Cancelled over the total.', 0.15),
    patientCancellationRate: rate('Cancelled by the patient over the total.', 0.1),
    doctorCancellationRate: rate('Cancelled by the doctor over the total.', 0.05),
    occupancyRate: rate('Occupied slots over offered slots, at most 1.', 0.708),
  })
  .openapi({ description: 'Totals and rates of a period.' });

const periodSchema = z.object({
  from: z.iso.date().openapi({ description: 'First day, in the São Paulo time zone.', example: '2026-10-21' }),
  to: z.iso.date().openapi({ description: 'Last day, included.', example: '2026-11-19' }),
});

export const doctorInsightsSchema = registry.register(
  'DoctorInsights',
  z.object({
    period: periodSchema.extend({ days: z.int().positive().openapi({ example: 30 }) }),
    previousPeriod: periodSchema.openapi({ description: 'The period of the same length right before, for the variations.' }),
    current: totalsSchema,
    previous: totalsSchema,
    series: z
      .array(z.object({ date: z.iso.date().openapi({ example: '2026-11-19' }), ...countsShape }))
      .openapi({ description: 'One point per day of the period, from oldest to newest, for the sparklines.' }),
  }),
);

export type InsightsQuery = z.infer<typeof insightsQuery>;
export type DoctorInsights = z.infer<typeof doctorInsightsSchema>;
export type InsightTotals = DoctorInsights['current'];
export type InsightDay = DoctorInsights['series'][number];
