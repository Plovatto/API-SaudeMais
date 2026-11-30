import { bookingKinds } from '../../database/schema/bookings.js';
import type { Clock } from '../../lib/clock.js';
import type { Locale } from '../../lib/locale.js';
import { currentLocale } from '../../lib/locale-context.js';
import { addCivilDays, civilDateIn, civilPeriodIn, CLINIC_TIME_ZONE, DAY } from '../../lib/time.js';
import { noStatusTotals } from '../bookings/bookings.repository.js';
import type { FreeTextTranslator } from '../content-translations/content-translations.free-text.js';
import { translateRatingComments } from '../visit-ratings/visit-ratings.texts.js';
import { reportFileName } from './admin-reports.export.js';
import {
  DEFAULT_REPORT_DAYS,
  MAX_DAILY_DAYS,
  averageOf,
  rateOf,
  shareOf,
  type AdminInsights,
  type AdminOperations,
  type OperationTotals,
  reportPeriod,
  type AdminReport,
  type ReportExportQuery,
  type ReportFormat,
  type ReportsQuery,
} from './admin-reports.model.js';
import { renderReportPdf } from './admin-reports.pdf.js';
import { summarizeOperations } from './admin-reports.operations.js';
import type { AdminReportsRepository } from './admin-reports.repository.js';
import { renderReportXlsx } from './admin-reports.xlsx.js';

const noKindTotals = {
  ...noStatusTotals,
  lateCancellations: 0,
  cancelledBy: { patient: 0, doctor: 0, admin: 0, system: 0 },
};

const noLeadTime = {
  sameDay: 0,
  upTo3Days: 0,
  upTo7Days: 0,
  upTo14Days: 0,
  upTo30Days: 0,
  over30Days: 0,
  medianHours: null,
  rescheduledBookings: 0,
  reschedules: 0,
};

function rendererFor(format: ReportFormat) {
  switch (format) {
    case 'pdf':
      return renderReportPdf;
    case 'xlsx':
      return renderReportXlsx;
  }
}

const occupancyOf = (offered: readonly { offered: number }[], booked: number) => {
  const total = offered.reduce((sum, row) => sum + row.offered, 0);
  return { offered: total, booked, occupancy: shareOf(booked, total) };
};

function trendOf(buckets: readonly { bucket: number; points: number; ratings: number }[], starts: readonly string[]) {
  const byBucket = new Map(buckets.map((row) => [row.bucket, row]));
  const points = buckets.reduce((sum, row) => sum + row.points, 0);
  const ratings = buckets.reduce((sum, row) => sum + row.ratings, 0);
  return {
    average: averageOf(points, ratings),
    ratings,
    series: starts.map((start, index) => {
      const row = byBucket.get(index);
      return { start, average: row ? averageOf(row.points, row.ratings) : null, ratings: row?.ratings ?? 0 };
    }),
  };
}


export class AdminReportsService {
  constructor(
    private readonly repository: AdminReportsRepository,
    private readonly freeText: FreeTextTranslator,
    private readonly clock: Clock,
  ) {}

  private periodOf(query: ReportsQuery, now: Date) {
    const to = query.to ?? civilDateIn(CLINIC_TIME_ZONE, now);
    const period = reportPeriod.parse({ from: query.from ?? addCivilDays(to, 1 - DEFAULT_REPORT_DAYS), to });
    const length = (Date.parse(period.to) - Date.parse(period.from)) / DAY + 1;
    const days = length > MAX_DAILY_DAYS ? 7 : 1;
    return {
      dates: period,
      range: civilPeriodIn(CLINIC_TIME_ZONE, period),
      buckets: { from: period.from, days },
      period: { ...period, granularity: days === 1 ? ('day' as const) : ('week' as const) },
      starts: Array.from({ length: Math.ceil(length / days) }, (_, index) => addCivilDays(period.from, index * days)),
    };
  }

  async report(query: ReportsQuery, now = this.clock.now(), locale = currentLocale()): Promise<AdminReport> {
    const { range, buckets, period, starts } = this.periodOf(query, now);
    const { kinds, series, topSpecialties, topExamTypes } = await this.repository.report(range, buckets, now, locale);
    const byKind = new Map(kinds.map(({ kind, ...totals }) => [kind, totals]));
    const byBucket = new Map(series.map(({ bucket, ...totals }) => [bucket, totals]));
    const appointments = byKind.get('appointment') ?? noKindTotals;
    return {
      period,
      appointments: { ...appointments, noShowRate: rateOf(appointments.noShow, appointments.completed) },
      exams: byKind.get('exam') ?? noKindTotals,
      series: starts.map((start, index) => ({ start, ...(byBucket.get(index) ?? noStatusTotals) })),
      topSpecialties,
      topExamTypes,
    };
  }

  async insights(query: ReportsQuery, now = this.clock.now(), locale = currentLocale()): Promise<AdminInsights> {
    const { dates, range, buckets, period, starts } = this.periodOf(query, now);
    const { signups, leadTime, offered, booked, satisfaction, ...rest } = await this.repository.insights(
      range,
      buckets,
      now,
      locale,
      dates,
    );
    const { rescheduledBookings, reschedules, ...lead } = leadTime[0] ?? noLeadTime;
    const byBucket = new Map(signups.map(({ bucket, total }) => [bucket, total]));
    return {
      period,
      ...rest,
      leadTime: lead,
      signups: {
        total: signups.reduce((total, bucket) => total + bucket.total, 0),
        series: starts.map((start, index) => ({ start, total: byBucket.get(index) ?? 0 })),
      },
      reschedules: { bookings: rescheduledBookings, total: reschedules },
      occupancy: occupancyOf(offered, booked[0]?.total ?? 0),
      satisfaction: trendOf(satisfaction, starts),
    };
  }

  async operationTotals(query: ReportsQuery, now = this.clock.now(), locale = currentLocale()): Promise<OperationTotals> {
    return (await this.operationRows(query, now, locale)).totals;
  }

  async operations(query: ReportsQuery, now = this.clock.now(), locale = currentLocale()): Promise<AdminOperations> {
    const { totals, comments } = await this.operationRows(query, now, locale);
    const translated = await translateRatingComments(
      this.freeText,
      comments.map(({ id, comment, locale: source, doctor }) => ({ id, comment, locale: source, names: [doctor] })),
    );
    return {
      ...totals,
      comments: comments.map(({ id: _id, locale: _locale, comment, ...row }, index) => ({
        ...row,
        comment: translated[index] ?? comment,
      })),
    };
  }

  private async operationRows(query: ReportsQuery, now: Date, locale: Locale) {
    const { dates, range, period } = this.periodOf(query, now);
    const { leadTime, comments, ...rows } = await this.repository.operations(range, dates, now, locale);
    const totals: OperationTotals = {
      period,
      ...summarizeOperations(rows, locale),
      leadTime: bookingKinds.map(
        (kind) => leadTime.find((row) => row.kind === kind) ?? { kind, bookings: 0, averageHours: null },
      ),
    };
    return { totals, comments };
  }

  async export({ format, ...query }: ReportExportQuery, locale: Locale) {
    const now = this.clock.now();
    const [report, insights, operations] = await Promise.all([
      this.report(query, now, locale),
      this.insights(query, now, locale),
      this.operations(query, now, locale),
    ]);
    return {
      fileName: reportFileName(report, format, locale),
      content: await rendererFor(format)(report, { ...insights, operations }, now, locale),
    };
  }
}
