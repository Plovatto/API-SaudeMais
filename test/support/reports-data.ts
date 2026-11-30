import { onlyLoaded, type ReportsSource } from '@/modules/assistant/reports/reports.data.js';
import type { ReportPart, ReportsData } from '@/modules/assistant/reports/reports.metrics.js';
import type { Period } from '@/modules/assistant/reports/reports.periods.js';
import { addCivilDays, DAY } from '@/lib/time.js';

const noStatus = { total: 0, pending: 0, confirmed: 0, awaitingRecord: 0, completed: 0, noShow: 0, cancelled: 0, expired: 0 };
const noKind = {
  ...noStatus,
  lateCancellations: 0,
  cancelledBy: { patient: 0, doctor: 0, admin: 0, system: 0 },
};
const noOperation = {
  offered: 0,
  booked: 0,
  occupancy: null,
  completed: 0,
  noShow: 0,
  noShowRate: null,
  awaitingRecord: 0,
  lateCancellations: 0,
  average: null,
  ratings: 0,
  distribution: [0, 0, 0, 0, 0],
  topTags: [],
};

export interface DataShape {
  appointments?: { total: number; completed: number; cancelled: number; noShow: number };
  exams?: { total: number; completed: number; cancelled: number };
  daily?: { total: number; completed: number; cancelled: number }[];
  signups?: number[];
  ratings?: { average: number | null; ratings: number }[];
  doctors?: { id: string; name: string; total: number; completed: number; cancelled: number; noShowRate: number | null; occupancy: number | null; average: number | null }[];
  units?: { id: string; name: string; appointments: number; exams: number }[];
  specialties?: { id: string; name: string; total: number }[];
  specialtyOutcomes?: { id: string; name: string; total: number; completed: number; noShow: number; cancelled: number }[];
  heatmap?: { weekday: number; hour: number; total: number }[];
  occupancy?: number | null;
  medianHours?: number | null;
  reschedules?: number;
}

export const lengthOfPeriod = ({ from, to }: Period) => Math.round((Date.parse(to) - Date.parse(from)) / DAY) + 1;

export function reportsData(period: Period, shape: DataShape = {}): ReportsData {
  const length = lengthOfPeriod(period);
  const step = length > 62 ? 7 : 1;
  const starts = Array.from({ length: Math.ceil(length / step) }, (_, index) => addCivilDays(period.from, index * step));
  const granularity = step === 1 ? ('day' as const) : ('week' as const);
  const appointments = { ...noKind, ...shape.appointments };
  const ratings = shape.ratings ?? [];
  const points = ratings.reduce((sum, row) => sum + (row.average ?? 0) * row.ratings, 0);
  const ratingCount = ratings.reduce((sum, row) => sum + row.ratings, 0);
  const doctors = shape.doctors ?? [];
  return {
    report: {
      period: { ...period, granularity },
      appointments: {
        ...appointments,
        noShowRate:
          appointments.noShow + appointments.completed === 0
            ? null
            : Math.round((appointments.noShow / (appointments.noShow + appointments.completed)) * 1000) / 1000,
      },
      exams: { ...noKind, ...shape.exams },
      series: starts.map((start, index) => ({ start, ...noStatus, ...shape.daily?.[index] })),
      topSpecialties: shape.specialties ?? [],
      topExamTypes: [],
    },
    insights: {
      period: { ...period, granularity },
      heatmap: shape.heatmap ?? [],
      leadTime: { sameDay: 0, upTo3Days: 0, upTo7Days: 0, upTo14Days: 0, upTo30Days: 0, over30Days: 0, medianHours: shape.medianHours ?? null },
      doctors: doctors.map(({ id, name, total, completed, cancelled }) => ({ id, name, total, completed, cancelled, noShow: 0 })),
      units: (shape.units ?? []).map(({ id, name, appointments: count, exams }) => ({
        id,
        name,
        total: count + exams,
        completed: 0,
        noShow: 0,
        cancelled: 0,
        appointments: count,
        exams,
      })),
      specialties: shape.specialtyOutcomes ?? [],
      signups: {
        total: (shape.signups ?? []).reduce((sum, value) => sum + value, 0),
        series: starts.map((start, index) => ({ start, total: shape.signups?.[index] ?? 0 })),
      },
      reschedules: { bookings: shape.reschedules ?? 0, total: shape.reschedules ?? 0 },
      occupancy: { offered: 100, booked: 0, occupancy: shape.occupancy ?? null },
      satisfaction: {
        average: ratingCount === 0 ? null : Math.round((points / ratingCount) * 10) / 10,
        ratings: ratingCount,
        series: starts.map((start, index) => ({
          start,
          average: ratings[index]?.average ?? null,
          ratings: ratings[index]?.ratings ?? 0,
        })),
      },
    },
    operations: {
      period: { ...period, granularity },
      doctors: doctors.map(({ id, name, noShowRate, occupancy, average }) => ({
        ...noOperation,
        id,
        name,
        noShowRate,
        occupancy,
        average,
      })),
      units: [],
      satisfaction: { average: null, ratings: 0, distribution: [0, 0, 0, 0, 0], topTags: [] },
      leadTime: [
        { kind: 'appointment', bookings: 0, averageHours: null },
        { kind: 'exam', bookings: 0, averageHours: null },
      ],
    },
  };
}

export class FixtureSource implements ReportsSource {
  readonly loads: Period[] = [];
  readonly parts: (readonly ReportPart[])[] = [];
  private readonly shapes = new Map<string, DataShape>();

  set(period: Period, shape: DataShape): this {
    this.shapes.set(`${period.from}|${period.to}`, shape);
    return this;
  }

  load(period: Period, _now: Date, _locale: string, parts: readonly ReportPart[]): Promise<ReportsData> {
    this.loads.push(period);
    this.parts.push(parts);
    const data = reportsData(period, this.shapes.get(`${period.from}|${period.to}`));
    return Promise.resolve(onlyLoaded(Object.fromEntries(parts.map((part) => [part, data[part]]))));
  }
}
