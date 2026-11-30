import type { BookingStatus } from '../../database/schema/bookings.js';
import { CLINIC_TIME_ZONE, DAY, HOUR, instantOfWallClock, MINUTE, wallClockIn } from '../../lib/time.js';
import { isWorkday } from '../../lib/week.js';
import type { SampleBooking } from './seed.repository.js';

type BookingActor = Pick<SampleBooking['events'][number], 'actorType' | 'actorUserId'>;

type Transition = Extract<BookingStatus, 'confirmed' | 'completed'>;

export type BookingHistory = readonly [Extract<BookingStatus, 'pending' | 'confirmed'>, ...Transition[]];

export function sampleDay(now: Date, dayOffset: number): number {
  const step = dayOffset < 0 ? -DAY : DAY;
  const wallNow = wallClockIn(CLINIC_TIME_ZONE, now);
  let day = wallNow - (wallNow % DAY) + dayOffset * DAY;
  while (!isWorkday(new Date(day).getUTCDay())) day += step;
  return day;
}

export function sampleStart(now: Date, { dayOffset, minute }: { dayOffset: number; minute: number }): Date {
  return instantOfWallClock(CLINIC_TIME_ZONE, sampleDay(now, dayOffset) + minute * MINUTE);
}

export function historyEvents(
  history: BookingHistory,
  { patientId, actor, startsAt, endsAt, now }: {
    patientId: string;
    actor: BookingActor;
    startsAt: Date;
    endsAt: Date;
    now: Date;
  },
): SampleBooking['events'] {
  const [initial, ...transitions] = history;
  const createdAt = Math.min(now.getTime() - HOUR, startsAt.getTime() - 7 * DAY);
  return [
    { eventType: 'created', actorType: 'patient', actorUserId: patientId, toStatus: initial, createdAt: new Date(createdAt) },
    ...transitions.map((status, index) => ({
      ...actor,
      eventType: status,
      fromStatus: history[index],
      toStatus: status,
      createdAt: status === 'completed' ? endsAt : new Date(createdAt + (index + 1) * 10 * MINUTE),
    })),
  ];
}
