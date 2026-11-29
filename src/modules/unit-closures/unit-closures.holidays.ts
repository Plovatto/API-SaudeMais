import { civilDate, DAY } from '../../lib/time.js';

export const holidayKeys = [
  'new_year',
  'carnival_monday',
  'carnival_tuesday',
  'good_friday',
  'tiradentes',
  'labour_day',
  'corpus_christi',
  'independence_day',
  'our_lady_aparecida',
  'all_souls_day',
  'republic_day',
  'black_consciousness_day',
  'christmas',
] as const;
export type HolidayKey = (typeof holidayKeys)[number];

export interface NationalHoliday {
  date: string;
  key: HolidayKey;
  optional: boolean;
}

const fixed: [HolidayKey, string][] = [
  ['new_year', '01-01'],
  ['tiradentes', '04-21'],
  ['labour_day', '05-01'],
  ['independence_day', '09-07'],
  ['our_lady_aparecida', '10-12'],
  ['all_souls_day', '11-02'],
  ['republic_day', '11-15'],
  ['black_consciousness_day', '11-20'],
  ['christmas', '12-25'],
];

const fromEaster: [HolidayKey, number, boolean][] = [
  ['carnival_monday', -48, true],
  ['carnival_tuesday', -47, true],
  ['good_friday', -2, false],
  ['corpus_christi', 60, true],
];

export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return civilDate(Date.UTC(year, month - 1, day));
}

export function nationalHolidays(year: number): NationalHoliday[] {
  const easter = Date.parse(easterSunday(year));
  const prefix = String(year).padStart(4, '0');
  return [
    ...fixed.map(([key, day]) => ({ date: `${prefix}-${day}`, key, optional: false })),
    ...fromEaster.map(([key, offset, optional]) => ({ date: civilDate(easter + offset * DAY), key, optional })),
  ].sort((a, b) => a.date.localeCompare(b.date));
}
