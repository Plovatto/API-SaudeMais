import { z } from 'zod';
import { perLocale, type Locale } from '../../../lib/locale.js';
import { translate, type Message } from '../../../lib/messages.js';
import { addCivilDays } from '../../../lib/time.js';
import type { AssistantCard } from '../assistant.cards.js';
import { listCard } from './cards.js';
import { clinicDay, localDay, localOf, sameInstant } from './dates.js';
import { emptyTexts, listTitles } from './texts.js';

export const MAX_SEARCH_DAYS = 14;
const DAYS_SHOWN = 7;
const TIMES_SHOWN = 12;
const CARD_DAYS = 4;
const CARD_TIMES = 4;
const NOON = '12:00';

export const shifts = ['morning', 'afternoon'] as const;
export type Shift = (typeof shifts)[number];

interface SlotDay {
  date: string;
  slots: readonly { startsAt: string }[];
}

export const periodArgs = {
  from: localDay.optional().describe('First day in São Paulo, as YYYY-MM-DD. Defaults to today.'),
  to: localDay.optional().describe(`Last day, included, as YYYY-MM-DD. At most ${MAX_SEARCH_DAYS} days after from.`),
};

export const periodSchema = z.object(periodArgs);

export const slotArgs = {
  ...periodArgs,
  shift: z.enum(shifts).optional().describe('Only morning (before 12:00) or afternoon (from 12:00) times.'),
  rescheduling: z.uuid().optional().describe('Id of the booking being rescheduled, when choosing a new time for it.'),
};

export function searchPeriod(now: Date, { from, to }: z.infer<typeof periodSchema>) {
  const today = clinicDay(now);
  const start = from && from > today ? from : today;
  const last = addCivilDays(start, MAX_SEARCH_DAYS - 1);
  if (!to || to > last) return { from: start, to: last };
  return { from: start, to: to < start ? start : to };
}

const timeOf = (startsAt: string) => localOf(startsAt).slice(11);

const inShift = (time: string, shift?: Shift) => !shift || (shift === 'morning') === time < NOON;

export function timesByDay(days: readonly SlotDay[], shift?: Shift) {
  return days
    .map(({ date, slots }) => ({ date, times: slots.map(({ startsAt }) => timeOf(startsAt)).filter((time) => inShift(time, shift)) }))
    .filter(({ times }) => times.length > 0)
    .slice(0, DAYS_SHOWN)
    .map(({ date, times }) => ({ date, times: times.slice(0, TIMES_SHOWN) }));
}

const weekdayFormat = perLocale(
  (tag) => new Intl.DateTimeFormat(tag, { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: '2-digit' }),
);
const shortDayFormat = perLocale((tag) => new Intl.DateTimeFormat(tag, { timeZone: 'UTC', day: '2-digit', month: '2-digit' }));
const utcDay = (date: string) => new Date(`${date}T00:00:00Z`);

export const shortDay = (date: string, locale: Locale) => shortDayFormat(locale).format(utcDay(date));

const freeTimesOf = (subject: string): Message => ({
  pt: `${listTitles.freeTimes.pt} · ${subject}`,
  en: `${listTitles.freeTimes.en} · ${subject}`,
});

export function slotsCard(
  days: ReturnType<typeof timesByDay>,
  subject: string,
  promptOf: (day: string, time: string) => Message,
  locale: Locale,
): AssistantCard {
  const items = days.slice(0, CARD_DAYS).map(({ date, times }) => ({
    id: date,
    title: weekdayFormat(locale).format(utcDay(date)),
    buttons: times.slice(0, CARD_TIMES).map((time) => ({
      label: time,
      action: { type: 'prompt' as const, text: translate(promptOf(shortDay(date, locale), time), locale) },
    })),
  }));
  return listCard(freeTimesOf(subject), emptyTexts.freeTimes, items, locale);
}

export function hasSlot(days: readonly SlotDay[], instant: Date): boolean {
  return days.some(({ slots }) => slots.some(({ startsAt }) => sameInstant(startsAt, instant)));
}

export function timesOn(days: readonly SlotDay[], date: string): string[] {
  return days.find((day) => day.date === date)?.slots.map(({ startsAt }) => timeOf(startsAt)) ?? [];
}
