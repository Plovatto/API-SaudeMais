import { and, eq, gte, isNull, lte, or } from 'drizzle-orm';
import type { Database } from '../../database/pg-client.js';
import { unitClosures } from '../../database/schema/unit-closures.js';
import { unprocessableField } from '../../lib/app-error.js';
import { civilDate, civilDateIn, CLINIC_TIME_ZONE, DAY } from '../../lib/time.js';
import { closureMessages } from './unit-closures.messages.js';

export interface DayPeriod {
  from: string;
  to: string;
}

export const closuresOf = (unitId: string | null) =>
  unitId === null ? isNull(unitClosures.unitId) : or(eq(unitClosures.unitId, unitId), isNull(unitClosures.unitId));

export const overlapping = ({ from, to }: DayPeriod) =>
  and(lte(unitClosures.startsOn, to), gte(unitClosures.endsOn, from));

export function daysWithin({ from, to }: DayPeriod, period: DayPeriod): string[] {
  const first = Date.parse(from > period.from ? from : period.from);
  const last = Date.parse(to < period.to ? to : period.to);
  const days: string[] = [];
  for (let day = first; day <= last; day += DAY) days.push(civilDate(day));
  return days;
}

export async function closedDatesFrom(
  db: Pick<Database, 'select'>,
  unitId: string | null,
  period: DayPeriod,
): Promise<string[]> {
  const rows = await db
    .select({ from: unitClosures.startsOn, to: unitClosures.endsOn })
    .from(unitClosures)
    .where(and(closuresOf(unitId), overlapping(period)));
  return [...new Set(rows.flatMap((row) => daysWithin(row, period)))].sort();
}

export function ensureOpen(closedDates: readonly string[], startsAt: Date): void {
  if (closedDates.includes(civilDateIn(CLINIC_TIME_ZONE, startsAt))) throw unprocessableField(closureMessages.closedDay);
}
