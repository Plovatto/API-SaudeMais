import { perLocale, type Locale } from './locale.js';

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export function isoOrNull(date: Date | null): string | null {
  return date?.toISOString() ?? null;
}

export const CLINIC_TIME_ZONE = 'America/Sao_Paulo';

const DAY_FIELDS = { day: '2-digit', month: '2-digit', year: 'numeric' } as const;

export const HOUR_STYLE: Record<Locale, '2-digit' | 'numeric'> = { pt: '2-digit', en: 'numeric' };

export const clinicDateTime = perLocale(
  (tag, locale) =>
    new Intl.DateTimeFormat(tag, {
      timeZone: CLINIC_TIME_ZONE,
      ...DAY_FIELDS,
      hour: HOUR_STYLE[locale],
      minute: '2-digit',
    }),
);

const civilDayFormat = perLocale((tag) => new Intl.DateTimeFormat(tag, { timeZone: 'UTC', ...DAY_FIELDS }));

export function formatCivilDay(day: string, locale: Locale): string {
  return civilDayFormat(locale).format(new Date(`${day}T00:00:00Z`));
}

const offsetFormats = new Map<string, Intl.DateTimeFormat>();

function offsetMinutes(timeZone: string, date: Date): number {
  let format = offsetFormats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' });
    offsetFormats.set(timeZone, format);
  }
  const name = format.formatToParts(date).find((part) => part.type === 'timeZoneName')?.value;
  const match = /GMT([+-])(\d{2}):(\d{2})/.exec(name ?? '');
  if (!match) return 0;
  const minutes = Number(match[2]) * 60 + Number(match[3]);
  return match[1] === '-' ? -minutes : minutes;
}

export function wallClockIn(timeZone: string, instant: Date): number {
  return instant.getTime() + offsetMinutes(timeZone, instant) * MINUTE;
}

export function instantOfWallClock(timeZone: string, wallClock: number): Date {
  const guess = wallClock - offsetMinutes(timeZone, new Date(wallClock)) * MINUTE;
  return new Date(wallClock - offsetMinutes(timeZone, new Date(guess)) * MINUTE);
}

export function civilDate(wallClock: number): string {
  return new Date(wallClock).toISOString().slice(0, 10);
}

export function addCivilDays(day: string, days: number): string {
  return civilDate(Date.parse(day) + days * DAY);
}

export function civilDateIn(timeZone: string, instant: Date): string {
  return civilDate(wallClockIn(timeZone, instant));
}

export function civilYearsBefore(day: string, years: number): string {
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number);
  const shifted = new Date(Date.UTC(year - years, month - 1, date));
  return shifted.getUTCMonth() === month - 1 ? civilDate(shifted.getTime()) : civilDate(shifted.getTime() - DAY);
}

export function startOfDayIn(timeZone: string, date: Date): Date {
  const wallClock = wallClockIn(timeZone, date);
  return instantOfWallClock(timeZone, wallClock - (wallClock % DAY));
}

export interface DayRange {
  start: Date;
  end: Date;
}

export function dayRangeIn(timeZone: string, date: Date): DayRange {
  const start = startOfDayIn(timeZone, date);
  return { start, end: startOfDayIn(timeZone, new Date(start.getTime() + DAY + 2 * HOUR)) };
}

export function civilDayStartIn(timeZone: string, day: string, daysLater = 0): Date {
  return instantOfWallClock(timeZone, Date.parse(day) + daysLater * DAY);
}

export function civilPeriodIn(timeZone: string, { from, to }: { from: string; to: string }): DayRange {
  return { start: civilDayStartIn(timeZone, from), end: civilDayStartIn(timeZone, to, 1) };
}
