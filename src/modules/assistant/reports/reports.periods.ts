import { z } from 'zod';
import { addCivilDays, CLINIC_TIME_ZONE, civilDateIn, DAY } from '../../../lib/time.js';
import { MAX_REPORT_DAYS } from '../../admin-reports/admin-reports.model.js';
import { periodShape } from '../../doctors/doctors.model.js';

export interface Period {
  from: string;
  to: string;
}

export type PeriodProblem = 'end_before_start' | 'period_too_long' | 'future_period';

export const periodArgs = z.object(periodShape);

export const todayIn = (now: Date) => civilDateIn(CLINIC_TIME_ZONE, now);

export const lengthOf = ({ from, to }: Period) => Math.round((Date.parse(to) - Date.parse(from)) / DAY) + 1;

export function periodProblem(period: Period, today: string): PeriodProblem | null {
  if (period.to < period.from) return 'end_before_start';
  if (lengthOf(period) > MAX_REPORT_DAYS) return 'period_too_long';
  return period.to > today ? 'future_period' : null;
}

export function precedingPeriod(period: Period): Period {
  const to = addCivilDays(period.from, -1);
  return { from: addCivilDays(to, 1 - lengthOf(period)), to };
}

export function weekStartOf(day: string): string {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return addCivilDays(day, -((weekday + 6) % 7));
}
