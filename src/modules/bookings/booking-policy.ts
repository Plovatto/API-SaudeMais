import { ARRIVAL_WINDOW_MINUTES, type BookingKind, type BookingStatus } from '../../database/schema/bookings.js';
import { civilDateIn, CLINIC_TIME_ZONE, HOUR, MINUTE } from '../../lib/time.js';

export const cancelBlockedReasons = ['started', 'closed'] as const;
export const rescheduleBlockedReasons = ['window_closed', 'limit', ...cancelBlockedReasons] as const;

export interface PolicySettings {
  appointmentLateWindowHours: number;
  examLateWindowHours: number;
  maxReschedules: number;
}

export interface PolicySubject {
  kind: BookingKind;
  status: BookingStatus;
  startsAt: Date;
  rescheduleCount: number;
  attendanceConfirmedAt: Date | null;
  arrivedAt: Date | null;
}

export interface VisitProgress {
  arrivedAt: Date | null;
  startedAt: Date | null;
}

export interface BookingActions {
  canCancel: boolean;
  lateCancellation: boolean;
  cancelBlockedReason: (typeof cancelBlockedReasons)[number] | null;
  canReschedule: boolean;
  rescheduleBlockedReason: (typeof rescheduleBlockedReasons)[number] | null;
  reschedulesLeft: number;
  canConfirmAttendance: boolean;
}

export interface DoctorActions {
  canConfirm: boolean;
  canCancel: boolean;
  canComplete: boolean;
  canNoShow: boolean;
  canMarkArrival: boolean;
  canUndoArrival: boolean;
  canStart: boolean;
}

type Timing = Pick<PolicySubject, 'status' | 'startsAt'>;

const isActive = ({ status, startsAt }: Timing, now: Date) =>
  (status === 'pending' || status === 'confirmed') && startsAt > now;

export const arrivalOpensAt = (startsAt: Date) => new Date(startsAt.getTime() - ARRIVAL_WINDOW_MINUTES * MINUTE);

export const isArrivalOpen = (startsAt: Date, now: Date) =>
  now >= arrivalOpensAt(startsAt) && civilDateIn(CLINIC_TIME_ZONE, now) === civilDateIn(CLINIC_TIME_ZONE, startsAt);

export function doctorActions(booking: Timing & VisitProgress, now: Date): DoctorActions {
  const { status, startsAt, arrivedAt, startedAt } = booking;
  const active = isActive(booking, now);
  const confirmed = status === 'confirmed';
  const begun = confirmed && !active;
  const waiting = confirmed && arrivedAt !== null && startedAt === null;
  return {
    canConfirm: active && status === 'pending',
    canCancel: active && arrivedAt === null,
    canComplete: begun || (confirmed && startedAt !== null),
    canNoShow: begun && arrivedAt === null,
    canMarkArrival: confirmed && arrivedAt === null && isArrivalOpen(startsAt, now),
    canUndoArrival: waiting,
    canStart: waiting,
  };
}

export function bookingActions(booking: PolicySubject, settings: PolicySettings, now: Date): BookingActions {
  const { kind, status, startsAt, rescheduleCount, attendanceConfirmedAt, arrivedAt } = booking;
  const active = isActive(booking, now) && arrivedAt === null;
  const windowHours = kind === 'exam' ? settings.examLateWindowHours : settings.appointmentLateWindowHours;
  const late = active && status === 'confirmed' && startsAt.getTime() - windowHours * HOUR < now.getTime();
  const reschedulesLeft = Math.max(0, settings.maxReschedules - rescheduleCount);
  const cancelBlockedReason = active ? null : status === 'confirmed' ? 'started' : 'closed';
  const rescheduleBlockedReason =
    cancelBlockedReason ?? (late ? 'window_closed' : reschedulesLeft === 0 ? 'limit' : null);
  return {
    canCancel: active,
    lateCancellation: late,
    cancelBlockedReason,
    canReschedule: rescheduleBlockedReason === null,
    rescheduleBlockedReason,
    reschedulesLeft,
    canConfirmAttendance: active && status === 'confirmed' && attendanceConfirmedAt === null,
  };
}
