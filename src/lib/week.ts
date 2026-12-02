import '../docs/zod-extend.js';
import { z } from 'zod';
import { localized, type Message } from './messages.js';

export const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;
export const WORKDAYS = [1, 2, 3, 4, 5] as const;

export function isWorkday(day: number): boolean {
  return (WORKDAYS as readonly number[]).includes(day);
}

export const weekday = z.int().min(0).max(6).openapi({ description: '0 = Sunday, 6 = Saturday.', example: 1 });

const minuteOfDay = (min: number, max: number) =>
  z.int().min(min).max(max).multipleOf(5, localized({
    pt: 'Use múltiplos de 5 minutos.',
    en: 'Use multiples of 5 minutes.',
  }));

export const startMinute = minuteOfDay(0, 1435);
export const endMinute = minuteOfDay(5, 1440);

export function endsAfterStart<T extends z.ZodType, S extends string, E extends string>(
  schema: T,
  start: S,
  end: E,
  message: Message,
): T {
  return schema.refine(
    (value) => {
      const period = value as Record<S | E, number>;
      return period[start] < period[end];
    },
    { path: [end], ...localized(message) },
  );
}

export const weekList = <T extends z.ZodType<{ weekday: number }>>(item: T) =>
  z
    .array(item)
    .refine(
      (items) => new Set(items.map((entry) => entry.weekday)).size === items.length,
      localized({ pt: 'Informe cada dia uma vez só.', en: 'Enter each day only once.' }),
    );
