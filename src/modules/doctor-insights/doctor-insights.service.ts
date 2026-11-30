import type { Clock } from '../../lib/clock.js';
import { addCivilDays, civilDateIn, civilPeriodIn, CLINIC_TIME_ZONE } from '../../lib/time.js';
import { rateOf } from '../admin-reports/admin-reports.model.js';
import type { DoctorInsights, InsightDay, InsightsQuery, InsightTotals } from './doctor-insights.model.js';
import type { DoctorInsightsRepository } from './doctor-insights.repository.js';

type Read = Awaited<ReturnType<DoctorInsightsRepository['read']>>;
type DailyCounts = Read['counts'][number];

interface Period {
  from: string;
  to: string;
}

const noCounts: Omit<DailyCounts, 'day'> = {
  total: 0,
  completed: 0,
  noShow: 0,
  awaitingRecord: 0,
  cancelled: 0,
  cancelledByPatient: 0,
  cancelledByDoctor: 0,
  booked: 0,
};

const share = (part: number, whole: number) => rateOf(part, whole - part);

const within = ({ from, to }: Period) => (day: string) => day >= from && day <= to;

export function medianOf(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 1 ? (sorted[middle] ?? 0) : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
  return Math.round(median * 10) / 10;
}

function daysOf({ from, to }: Period): string[] {
  const days: string[] = [];
  for (let day = from; day <= to; day = addCivilDays(day, 1)) days.push(day);
  return days;
}

function summarize(read: Read, inPeriod: (day: string) => boolean, periodStart: string) {
  const counts = read.counts
    .filter(({ day }) => inPeriod(day))
    .reduce<Omit<DailyCounts, 'day'>>((sum, { day: _day, ...row }) => {
      const next = { ...sum };
      for (const key of Object.keys(noCounts) as (keyof typeof noCounts)[]) next[key] = sum[key] + row[key];
      return next;
    }, noCounts);
  const visits = read.visits.filter(({ day }) => inPeriod(day));
  const patients = (fresh: boolean) =>
    new Set(visits.filter(({ firstDay }) => firstDay >= periodStart === fresh).map(({ patientId }) => patientId)).size;
  const offered = [...read.offered].filter(([day]) => inPeriod(day)).reduce((sum, [, slots]) => sum + slots, 0);
  return {
    ...counts,
    offered,
    medianConfirmHours: medianOf(read.confirmations.filter(({ day }) => inPeriod(day)).map(({ hours }) => hours)),
    newPatients: patients(true),
    returningPatients: patients(false),
  };
}

function totalsOf(read: Read, period: Period): InsightTotals {
  const totals = summarize(read, within(period), period.from);
  return {
    ...totals,
    noShowRate: rateOf(totals.noShow, totals.completed),
    cancellationRate: share(totals.cancelled, totals.total),
    patientCancellationRate: share(totals.cancelledByPatient, totals.total),
    doctorCancellationRate: share(totals.cancelledByDoctor, totals.total),
    occupancyRate: totals.offered === 0 ? null : Math.min(1, share(totals.booked, totals.offered) ?? 0),
  };
}

function dayOf(read: Read, date: string): InsightDay {
  const { cancelledByPatient: _patient, cancelledByDoctor: _doctor, ...day } = summarize(
    read,
    (candidate) => candidate === date,
    date,
  );
  return { date, ...day };
}

export class DoctorInsightsService {
  constructor(
    private readonly repository: DoctorInsightsRepository,
    private readonly clock: Clock,
  ) {}

  async insights(doctorId: string, query: InsightsQuery): Promise<DoctorInsights> {
    const now = this.clock.now();
    const days = Number(query.days);
    const to = addCivilDays(civilDateIn(CLINIC_TIME_ZONE, now), -1);
    const period = { from: addCivilDays(to, 1 - days), to };
    const previousPeriod = { from: addCivilDays(period.from, -days), to: addCivilDays(period.from, -1) };
    const whole = { from: previousPeriod.from, to: period.to };
    const read = await this.repository.read(doctorId, { ...whole, ...civilPeriodIn(CLINIC_TIME_ZONE, whole) }, now);
    return {
      period: { ...period, days },
      previousPeriod,
      current: totalsOf(read, period),
      previous: totalsOf(read, previousPeriod),
      series: daysOf(period).map((date) => dayOf(read, date)),
    };
  }
}
