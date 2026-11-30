import { z } from 'zod';
import type { Locale } from '../../../lib/locale.js';
import {
  civilDate,
  civilDateIn,
  clinicDateTime,
  CLINIC_TIME_ZONE,
  instantOfWallClock,
  wallClockIn,
} from '../../../lib/time.js';

const LOCAL_DATE_TIME = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/;
const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;

function isRealDay(day: string): boolean {
  const parsed = Date.parse(`${day}T00:00:00Z`);
  return !Number.isNaN(parsed) && civilDate(parsed) === day;
}

function isLocalDateTime(value: string): boolean {
  const match = LOCAL_DATE_TIME.exec(value);
  if (!match) return false;
  const [, day = '', hours = '', minutes = ''] = match;
  return isRealDay(day) && Number(hours) < 24 && Number(minutes) < 60;
}

export const localDateTime = z
  .string()
  .refine(isLocalDateTime)
  .describe('Date and time in São Paulo, as YYYY-MM-DDTHH:mm, without offset.');

export const localDay = z
  .string()
  .refine((value) => LOCAL_DATE.test(value) && isRealDay(value))
  .describe('Day in São Paulo, as YYYY-MM-DD.');

export function instantOfLocal(value: string): Date {
  return instantOfWallClock(CLINIC_TIME_ZONE, Date.parse(`${value}:00Z`));
}

export function localOf(instant: Date | string): string {
  return new Date(wallClockIn(CLINIC_TIME_ZONE, new Date(instant))).toISOString().slice(0, 16);
}

export function clinicDay(instant: Date | string): string {
  return civilDateIn(CLINIC_TIME_ZONE, new Date(instant));
}

export function displayOf(instant: Date | string, locale: Locale): string {
  return clinicDateTime(locale).format(new Date(instant));
}

export function sameInstant(a: Date | string, b: Date | string): boolean {
  return new Date(a).getTime() === new Date(b).getTime();
}
