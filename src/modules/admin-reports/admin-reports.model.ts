import '../../docs/zod-extend.js';
import { z } from 'zod';
import { countSchema } from '../../docs/common-schemas.js';
import { registry } from '../../docs/registry.js';
import { bookingKinds } from '../../database/schema/bookings.js';
import { MAX_RATING_SCORE, visitRatingTags } from '../../database/schema/visit-ratings.js';
import { readerName } from '../catalog/catalog.model.js';
import { civilDay, periodShape, withPeriodRules } from '../doctors/doctors.model.js';

export const MAX_REPORT_DAYS = 366;
export const DEFAULT_REPORT_DAYS = 30;
export const MAX_DAILY_DAYS = 62;
export const TOP_ITEMS = 5;
export const TOP_DOCTORS = 10;
export const TOP_TAGS = 3;
export const LATEST_COMMENTS = 50;

export const reportsQuery = z.strictObject({
  from: civilDay.optional().openapi({
    description: `First day, in São Paulo time. Without it, ${DEFAULT_REPORT_DAYS - 1} days before the last one, which defaults to today.`,
    example: '2026-10-22',
  }),
  to: civilDay.optional().openapi({
    description: 'Last day, inclusive, in São Paulo time. Without it, today.',
    example: '2026-11-20',
  }),
});

export const exportMediaTypes = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
} as const;

type ExportFormat = keyof typeof exportMediaTypes;

const reportFormats = Object.keys(exportMediaTypes) as [ExportFormat, ...ExportFormat[]];

export const reportExportQuery = reportsQuery.extend({
  format: z.enum(reportFormats).openapi({
    description: 'File format: `pdf` for printing or `xlsx` to open in a spreadsheet.',
    example: 'pdf',
  }),
});

export const reportPeriod = withPeriodRules(z.object(periodShape), MAX_REPORT_DAYS);

const periodSchema = z.object({
  from: z.iso.date().openapi({ description: 'First day, in São Paulo time.', example: '2026-10-22' }),
  to: z.iso.date().openapi({ description: 'Last day, inclusive.', example: '2026-11-20' }),
  granularity: z.enum(['day', 'week']).openapi({
    description: `Size of the series intervals: day for periods up to ${MAX_DAILY_DAYS} days, week above that.`,
    example: 'day',
  }),
});

const statusTotalsShape = {
  total: countSchema('All bookings in the period.', 140),
  pending: countSchema('Requests awaiting confirmation that have not started yet.', 6),
  confirmed: countSchema('Confirmed bookings that have not started yet.', 30),
  awaitingRecord: countSchema('Confirmed bookings that have started and await a record.', 3),
  completed: countSchema('Completed.', 80),
  noShow: countSchema('Recorded no-shows.', 7),
  cancelled: countSchema('Cancelled.', 12),
  expired: countSchema('Requests that were not confirmed in time.', 2),
};

const kindTotalsSchema = z.object({
  ...statusTotalsShape,
  lateCancellations: countSchema('Cancelled by the patient within the late cancellation window.', 4),
  cancelledBy: z
    .object({
      patient: countSchema('Cancelled by the patient.', 8),
      doctor: countSchema('Cancelled by the doctor.', 2),
      admin: countSchema('Cancelled by an administrator.', 1),
      system: countSchema('Cancelled by the system, such as when deactivating an account.', 1),
    })
    .openapi({ description: 'Cancellations by who cancelled.' }),
});

const rankedSchema = z.object({
  id: z.uuid(),
  name: readerName('Cardiology'),
  total: countSchema(
    'Bookings in the period in any status, including cancelled and not confirmed in time.',
    42,
  ),
});

export const adminReportSchema = registry.register(
  'AdminReport',
  z.object({
    period: periodSchema,
    appointments: kindTotalsSchema
      .extend({
        noShowRate: z.number().min(0).max(1).nullable().openapi({
          description: 'No-shows over completed plus no-shows, from 0 to 1 with three decimal places; null with neither.',
          example: 0.08,
        }),
      })
      .openapi({ description: 'Appointments in the period, by current status.' }),
    exams: kindTotalsSchema.openapi({
      description:
        'Exams in the period, by current status. Exams have no request to confirm and no no-show, so those totals are always 0; `awaitingRecord` counts exams in progress, which have started and not yet finished.',
    }),
    series: z
      .array(
        z.object({
          start: z.iso.date().openapi({ description: 'First day of the interval.', example: '2026-10-22' }),
          ...statusTotalsShape,
        }),
      )
      .openapi({
        description:
          'Appointments and exams per interval, by current status, from the first to the last day of the period, including empty intervals. Weeks start on the first day of the period; the last one may be shorter.',
      }),
    topSpecialties: z.array(rankedSchema).openapi({
      description: `The ${TOP_ITEMS} specialties with the most appointments in the period, in any status (including cancelled and not confirmed in time), from highest to lowest; ties broken by name.`,
    }),
    topExamTypes: z.array(rankedSchema).openapi({
      description: `The ${TOP_ITEMS} exam types with the most bookings in the period, in any status (including cancelled), from highest to lowest; ties broken by name.`,
    }),
  }),
);

const outcomeShape = {
  total: countSchema('Bookings in the period in any status.', 42),
  completed: countSchema('Completed.', 30),
  noShow: countSchema('Recorded no-shows.', 4),
  cancelled: countSchema('Cancelled.', 5),
};

const shareSchema = (description: string, example: number | null) =>
  z.number().min(0).nullable().openapi({ description, example });

const averageSchema = (description: string, example: number | null) =>
  z.number().min(1).max(MAX_RATING_SCORE).nullable().openapi({ description, example });

const satisfactionShape = {
  average: averageSchema('Average of the scores, with one decimal place; null without ratings.', 4.6),
  ratings: countSchema('Ratings of the bookings in the period.', 12),
  distribution: z
    .array(z.int().nonnegative())
    .length(MAX_RATING_SCORE)
    .openapi({ description: 'Ratings by score, from 1 to 5 stars, in that order.', example: [0, 0, 1, 3, 8] }),
  topTags: z
    .array(
      z.object({
        tag: z.enum(visitRatingTags).openapi({ example: 'punctuality' }),
        total: countSchema('Ratings with this tag.', 7),
      }),
    )
    .openapi({ description: `The ${TOP_TAGS} most selected tags, from most to least; ties broken by the fixed tag order.` }),
};

const operationShape = {
  offered: countSchema(
    'Slots offered in the period by the current weekly schedule, within the unit hours, excluding days off.',
    120,
  ),
  booked: countSchema('Appointments in the period that are pending, confirmed, completed or no-show.', 90),
  occupancy: shareSchema(
    'Booked appointments over offered slots, with three decimal places; exceeds 1 when the schedule shrank after the bookings and is null without slots.',
    0.75,
  ),
  completed: countSchema('Completed appointments.', 70),
  noShow: countSchema('Recorded no-shows.', 5),
  noShowRate: shareSchema('No-shows over completed plus no-shows, with three decimal places; null with neither.', 0.067),
  awaitingRecord: countSchema(
    'Confirmed appointments that have started and await the doctor to complete them or record the no-show; they never count as completed nor enter the no-show rate.',
    2,
  ),
  lateCancellations: countSchema('Late cancellations by the patient.', 3),
  ...satisfactionShape,
};

export const adminInsightsSchema = registry.register(
  'AdminInsights',
  z.object({
    period: periodSchema,
    heatmap: z
      .array(
        z.object({
          weekday: z.int().min(1).max(7).openapi({ description: 'ISO weekday: 1 is Monday and 7 is Sunday.', example: 2 }),
          hour: z.int().min(0).max(23).openapi({ description: 'Full hour of the start, in São Paulo time.', example: 9 }),
          total: countSchema('Bookings that start on this weekday and hour.', 12),
        }),
      )
      .openapi({
        description:
          'Non-cancelled and non-expired bookings in the period, by weekday and start hour. Only combinations with bookings appear.',
      }),
    leadTime: z
      .object({
        sameDay: countSchema('Booked less than 24 hours in advance.', 10),
        upTo3Days: countSchema('Booked 24 hours to less than 3 days in advance.', 20),
        upTo7Days: countSchema('Booked 3 to less than 7 days in advance.', 30),
        upTo14Days: countSchema('Booked 7 to less than 14 days in advance.', 25),
        upTo30Days: countSchema('Booked 14 to less than 30 days in advance.', 15),
        over30Days: countSchema('Booked 30 days or more in advance.', 5),
        medianHours: z.number().nonnegative().nullable().openapi({
          description: 'Median lead time in hours, with one decimal place; null without bookings in the period.',
          example: 96.5,
        }),
      })
      .openapi({
        description:
          'Lead time between the request and the start of the bookings in the period, in any status, in bands.',
      }),
    doctors: z
      .array(z.object({ id: z.uuid(), name: z.string().openapi({ example: 'Dra. Ana Ferreira' }), ...outcomeShape }))
      .openapi({
        description: `The ${TOP_DOCTORS} doctors with the most appointments in the period, in any status, from highest to lowest; ties broken by name.`,
      }),
    units: z
      .array(
        z.object({
          id: z.uuid(),
          name: readerName('Downtown Unit'),
          ...outcomeShape,
          appointments: countSchema('Appointments in the period.', 30),
          exams: countSchema('Exams in the period.', 12),
        }),
      )
      .openapi({
        description: 'All units with bookings in the period, from highest to lowest; ties broken by name.',
      }),
    specialties: z
      .array(z.object({ id: z.uuid(), name: readerName('Cardiology'), ...outcomeShape }))
      .openapi({
        description:
          'All specialties with appointments in the period, in any status, from highest to lowest; ties broken by name. Exams have no specialty and are left out.',
      }),
    signups: z
      .object({
        total: countSchema('Accounts created in the period.', 18),
        series: z
          .array(
            z.object({
              start: z.iso.date().openapi({ description: 'First day of the interval.', example: '2026-10-22' }),
              total: countSchema('Accounts created in the interval.', 2),
            }),
          )
          .openapi({ description: 'Accounts created per interval, with the same intervals as the report series.' }),
      })
      .openapi({ description: 'New accounts in the period.' }),
    reschedules: z
      .object({
        bookings: countSchema('Bookings in the period rescheduled at least once.', 9),
        total: countSchema('Sum of the reschedules of those bookings.', 11),
      })
      .openapi({ description: 'Reschedules of the bookings in the period.' }),
    occupancy: z
      .object({
        offered: operationShape.offered,
        booked: operationShape.booked,
        occupancy: operationShape.occupancy,
      })
      .openapi({ description: 'Schedule occupancy of all doctors in the period.' }),
    satisfaction: z
      .object({
        average: satisfactionShape.average,
        ratings: satisfactionShape.ratings,
        series: z
          .array(
            z.object({
              start: z.iso.date().openapi({ description: 'First day of the interval.', example: '2026-10-22' }),
              average: averageSchema('Average of the scores of the bookings in the interval; null without ratings.', 4.5),
              ratings: countSchema('Ratings of the bookings in the interval.', 3),
            }),
          )
          .openapi({ description: 'Satisfaction per interval, with the same intervals as the report series.' }),
      })
      .openapi({ description: 'Satisfaction with appointments and exams in the period, by booking start.' }),
  }),
);

export const adminOperationsSchema = registry.register(
  'AdminOperations',
  z.object({
    period: periodSchema,
    doctors: z
      .array(z.object({ id: z.uuid(), name: z.string().openapi({ example: 'Dra. Ana Ferreira' }), ...operationShape }))
      .openapi({
        description:
          'Doctors with slots or appointments in the period, with schedule occupancy, no-shows, late cancellations and appointment satisfaction, from highest to lowest occupancy; ties broken by name.',
      }),
    units: z
      .array(z.object({ id: z.uuid(), name: readerName('Downtown Unit'), ...operationShape }))
      .openapi({
        description:
          'Units with slots or bookings in the period. Occupancy and no-shows count the appointments of the unit doctors; late cancellations and satisfaction count appointments and exams. From highest to lowest occupancy; ties broken by name.',
      }),
    leadTime: z
      .array(
        z.object({
          kind: z.enum(bookingKinds).openapi({ example: 'appointment' }),
          bookings: countSchema('Bookings in the period of this kind, in any status.', 80),
          averageHours: z.number().nonnegative().nullable().openapi({
            description: 'Average lead time between the request and the start, in hours, with one decimal place; null without bookings.',
            example: 101.5,
          }),
        }),
      )
      .openapi({ description: 'Average lead time by kind, appointments first.' }),
    satisfaction: z
      .object(satisfactionShape)
      .openapi({ description: 'Overall satisfaction with appointments and exams in the period.' }),
    comments: z
      .array(
        z.object({
          kind: z.enum(bookingKinds).openapi({ example: 'appointment' }),
          doctor: z.string().nullable().openapi({ description: 'Doctor of the appointment; null for exams.', example: 'Dra. Ana Ferreira' }),
          unit: readerName('Downtown Unit'),
          visitedIn: z
            .string()
            .regex(/^\d{4}-\d{2}$/)
            .openapi({
              description: 'Month of the visit, in São Paulo time; the day is left out so the patient is not identified.',
              example: '2026-11',
            }),
          score: z.int().min(1).max(MAX_RATING_SCORE).openapi({ example: 5 }),
          comment: z.string().openapi({ description: 'Comment, translated to the request language when needed.', example: 'I was treated very well.' }),
        }),
      )
      .openapi({
        description: `The ${LATEST_COMMENTS} most recent comments from the ratings of the bookings in the period, newest first. They never identify the patient.`,
      }),
  }),
);

export function shareOf(part: number, whole: number): number | null {
  return whole === 0 ? null : Math.round((part / whole) * 1000) / 1000;
}

export function rateOf(part: number, rest: number): number | null {
  return shareOf(part, part + rest);
}

export function averageOf(points: number, count: number): number | null {
  return count === 0 ? null : Math.round((points / count) * 10) / 10;
}

export type ReportsQuery = z.infer<typeof reportsQuery>;
export type ReportExportQuery = z.infer<typeof reportExportQuery>;
export type ReportFormat = ReportExportQuery['format'];
export type AdminReport = z.infer<typeof adminReportSchema>;
export type AdminInsights = z.infer<typeof adminInsightsSchema>;
export type AdminOperations = z.infer<typeof adminOperationsSchema>;
export type OperationTotals = Omit<AdminOperations, 'comments'>;
