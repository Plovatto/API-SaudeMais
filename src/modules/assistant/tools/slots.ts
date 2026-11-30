import { z } from 'zod';
import { addCivilDays } from '../../../lib/time.js';
import { clinicDay, localDay, localOf, sameInstant } from './dates.js';

export const MAX_SEARCH_DAYS = 14;
const DAYS_SHOWN = 7;
const TIMES_SHOWN = 12;

interface SlotDay {
  date: string;
  slots: readonly { startsAt: string }[];
}

export const periodArgs = {
  from: localDay.optional().describe('First day in São Paulo, as YYYY-MM-DD. Defaults to today.'),
  to: localDay.optional().describe(`Last day, included, as YYYY-MM-DD. At most ${MAX_SEARCH_DAYS} days after from.`),
};

export const periodSchema = z.object(periodArgs);

export function searchPeriod(now: Date, { from, to }: z.infer<typeof periodSchema>) {
  const today = clinicDay(now);
  const start = from && from > today ? from : today;
  const last = addCivilDays(start, MAX_SEARCH_DAYS - 1);
  if (!to || to > last) return { from: start, to: last };
  return { from: start, to: to < start ? start : to };
}

const timeOf = (startsAt: string) => localOf(startsAt).slice(11);

export function timesByDay(days: readonly SlotDay[]) {
  return days
    .filter(({ slots }) => slots.length > 0)
    .slice(0, DAYS_SHOWN)
    .map(({ date, slots }) => ({ date, times: slots.slice(0, TIMES_SHOWN).map(({ startsAt }) => timeOf(startsAt)) }));
}

export function hasSlot(days: readonly SlotDay[], instant: Date): boolean {
  return days.some(({ slots }) => slots.some(({ startsAt }) => sameInstant(startsAt, instant)));
}

export function timesOn(days: readonly SlotDay[], date: string): string[] {
  return days.find((day) => day.date === date)?.slots.map(({ startsAt }) => timeOf(startsAt)) ?? [];
}
