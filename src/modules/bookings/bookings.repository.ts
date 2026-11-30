import { and, asc, count, eq, gt, gte, inArray, isNotNull, isNull, lt, lte, or, sql, type SQL } from 'drizzle-orm';
import type { PgUpdateSetSource } from 'drizzle-orm/pg-core';
import type { Database, Transaction } from '../../database/pg-client.js';
import {
  ARRIVAL_WINDOW_MINUTES,
  bookingEvents,
  bookings,
  effectiveStatus,
  isActiveFuture,
  isAwaitingRecord,
  isLateCancellation,
  type BookingKind,
  type BookingStatus,
  type CancellerRole,
} from '../../database/schema/bookings.js';
import { attendanceTokens } from '../../database/schema/attendance-tokens.js';
import { settings, specialties, units } from '../../database/schema/catalog.js';
import { examResults } from '../../database/schema/exam-results.js';
import { users } from '../../database/schema/users.js';
import type { Locale } from '../../lib/locale.js';
import { readSettings } from '../../lib/settings.js';
import { CLINIC_TIME_ZONE, dayRangeIn, isoOrNull, MINUTE, type DayRange } from '../../lib/time.js';
import { catalogName } from '../catalog/catalog.names.js';
import { identityComplete } from '../users/user.repository.js';
import { authorLocales } from '../content-translations/content-translations.authors.js';
import type { TextLocales } from './bookings.texts.js';
import {
  bookingActions,
  type BookingActions,
  type PolicySettings,
  type PolicySubject,
  type VisitProgress,
} from './booking-policy.js';

export type BookingSide = 'patient' | 'doctor';

export type Outcome = Extract<BookingStatus, 'completed' | 'no_show'>;

export type VisitStep = 'arrived' | 'arrival_undone' | 'started';

export interface CancelReason {
  text: string;
  locale: Locale;
}

export interface Canceller {
  role: CancellerRole;
  userId: string | null;
  reason?: CancelReason | null;
}

export interface ChangedBooking {
  id: string;
  patientId: string;
  doctorId: string | null;
  startsAt: Date;
}

interface CreatedBooking {
  bookingId: string;
  patientId: string;
  status: BookingStatus;
  now: Date;
}

export interface SeenBooking {
  id: string;
  startsAt: Date;
}

export interface Move {
  startsAt: Date;
  endsAt: Date;
  status?: BookingStatus;
  lane?: number;
}

interface Change {
  set: PgUpdateSetSource<typeof bookings>;
  where: SQL | undefined;
  event: Pick<
    typeof bookingEvents.$inferInsert,
    'eventType' | 'actorType' | 'actorUserId' | 'createdAt' | 'fromStartsAt' | 'toStartsAt'
  >;
}

export const placeColumns = (locale: Locale) => ({
  specialty: { id: specialties.id, name: catalogName('specialty', locale), council: specialties.council },
  unit: { id: units.id, name: catalogName('unit', locale), address: units.address, phone: units.phone },
});

export const cancellationColumns = {
  byRole: bookings.cancelledByRole,
  reason: bookings.cancelReason,
  reasonLocale: bookings.cancelReasonSourceLocale,
  reasonAuthor: authorLocales.cancelReasons,
  late: bookings.lateCancellation,
  cancelledAt: bookings.cancelledAt,
};

export const visitColumns = { arrivedAt: bookings.arrivedAt, startedAt: bookings.startedAt };

export const bookingColumns = (now: Date, locale: Locale) => ({
  id: bookings.id,
  status: effectiveStatus(now),
  startsAt: bookings.startsAt,
  endsAt: bookings.endsAt,
  notes: bookings.notes,
  notesLocale: bookings.notesSourceLocale,
  notesAuthor: authorLocales.bookingNotes,
  attendanceConfirmedAt: bookings.attendanceConfirmedAt,
  ...visitColumns,
  ...placeColumns(locale),
  cancellation: cancellationColumns,
});

interface CancellationRow {
  byRole: CancellerRole | null;
  reason: string | null;
  reasonLocale: Locale | null;
  reasonAuthor: Locale | null;
  late: boolean;
  cancelledAt: Date | null;
}

export function cancellationOf({ byRole, reason, late, cancelledAt }: CancellationRow) {
  return byRole && cancelledAt ? { byRole, reason, late, cancelledAt: cancelledAt.toISOString() } : null;
}

export function viewOf<
  T extends {
    startsAt: Date;
    endsAt: Date;
    notesLocale: Locale | null;
    notesAuthor: Locale | null;
    attendanceConfirmedAt: Date | null;
    cancellation: CancellationRow;
  },
>(row: T) {
  const { startsAt, endsAt, notesLocale, notesAuthor, attendanceConfirmedAt, cancellation, ...rest } = row;
  const locales: TextLocales = {
    notes: notesLocale,
    notesAuthor,
    cancelReason: cancellation.reasonLocale,
    cancelReasonAuthor: cancellation.reasonAuthor,
  };
  return {
    booking: {
      ...rest,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      attendanceConfirmedAt: isoOrNull(attendanceConfirmedAt),
      cancellation: cancellationOf(cancellation),
    },
    locales,
  };
}

export function visitViewOf<T extends Parameters<typeof viewOf>[0] & VisitProgress>(row: T) {
  const { arrivedAt, startedAt, ...rest } = row;
  const { booking, locales } = viewOf(rest);
  return { booking: { ...booking, arrivedAt: isoOrNull(arrivedAt), startedAt: isoOrNull(startedAt) }, locales };
}

export const hasResult = sql<boolean>`exists (select 1 from ${examResults} where ${examResults.bookingId} = ${bookings.id})`;

export const countWhere = (where: SQL | undefined) => sql<number>`count(*) filter (where ${where})`.mapWith(Number);

export const futureWith = (status: BookingStatus, now: Date) =>
  and(eq(bookings.status, status), gt(bookings.startsAt, now));

const withStatus = (status: BookingStatus, now: Date) => countWhere(eq(effectiveStatus(now), status));

export const statusTotals = (now: Date) => ({
  total: count(),
  pending: countWhere(futureWith('pending', now)),
  confirmed: countWhere(futureWith('confirmed', now)),
  awaitingRecord: countWhere(isAwaitingRecord(now)),
  completed: withStatus('completed', now),
  noShow: withStatus('no_show', now),
  cancelled: withStatus('cancelled', now),
  expired: withStatus('expired', now),
});

export const noStatusTotals = {
  total: 0,
  pending: 0,
  confirmed: 0,
  awaitingRecord: 0,
  completed: 0,
  noShow: 0,
  cancelled: 0,
  expired: 0,
};

export const startsWithin = ({ start, end }: DayRange) =>
  and(gte(bookings.startsAt, start), lt(bookings.startsAt, end));

const sideColumns = { patient: bookings.patientId, doctor: bookings.doctorId };

export function ofAccount(userId: string, sides: BookingSide[]): SQL {
  return or(...sides.map((side) => eq(sideColumns[side], userId))) ?? sql`false`;
}

export function seenBy(userId: string, side: BookingSide, { id, startsAt }: SeenBooking): SQL {
  return sql`${ofAccount(userId, [side])} and ${eq(bookings.id, id)} and ${eq(bookings.startsAt, startsAt)}`;
}

function policySettings(db: Pick<Database, 'select'>): Promise<PolicySettings> {
  return readSettings(db, {
    appointmentLateWindowHours: settings.appointmentLateWindowHours,
    examLateWindowHours: settings.examLateWindowHours,
    maxReschedules: settings.maxReschedules,
  });
}

export async function actionsAt(db: Pick<Database, 'select'>, now: Date) {
  const current = await policySettings(db);
  return (booking: PolicySubject) => bookingActions(booking, current, now);
}

export function splitActions<T extends Omit<PolicySubject, 'kind'>, A = BookingActions>(
  row: T,
  kind: PolicySubject['kind'],
  actionsOf: (booking: PolicySubject) => A,
) {
  const { rescheduleCount: _rescheduleCount, ...view } = row;
  return { view, actions: actionsOf({ ...row, kind }) };
}

export const attendedWithin = (doctorId: string, patientId: string, now: Date, windowMs: number): SQL | undefined =>
  and(
    eq(bookings.kind, 'appointment'),
    eq(bookings.doctorId, doctorId),
    eq(bookings.patientId, patientId),
    inArray(bookings.status, ['confirmed', 'completed']),
    or(lte(bookings.startsAt, now), isNotNull(bookings.startedAt)),
    gte(bookings.startsAt, new Date(now.getTime() - windowMs)),
  );

export const completedVisitsOf = (patientId: string): SQL | undefined =>
  and(eq(bookings.kind, 'appointment'), eq(bookings.patientId, patientId), eq(bookings.status, 'completed'));

export async function hasCompletedVisit(db: Pick<Database, '$count'>, patientId: string, doctorId: string) {
  return (await db.$count(bookings, and(completedVisitsOf(patientId), eq(bookings.doctorId, doctorId)))) > 0;
}

export function exceptOwn(patientId: string, id: string | undefined): SQL | undefined {
  return id === undefined ? undefined : sql`not (${eq(bookings.id, id)} and ${eq(bookings.patientId, patientId)})`;
}

export async function hasActiveFuture(
  db: Pick<Database, '$count'>,
  scope: SQL | undefined,
  now: Date,
): Promise<boolean> {
  return (await db.$count(bookings, and(isActiveFuture(now), scope))) > 0;
}

export async function futureBookingCounts(db: Pick<Database, 'select'>, userId: string, now: Date) {
  const [row] = await db
    .select({
      futureAppointmentsAsPatient: countWhere(eq(bookings.patientId, userId)),
      futureAppointmentsAsDoctor: countWhere(eq(bookings.doctorId, userId)),
    })
    .from(bookings)
    .where(and(isActiveFuture(now), ofAccount(userId, ['patient', 'doctor'])));
  return row ?? { futureAppointmentsAsPatient: 0, futureAppointmentsAsDoctor: 0 };
}

export interface PatientState {
  identityComplete: boolean;
}

export function asPatient<T>(
  db: Database,
  patientId: string,
  work: (tx: Transaction, patient: PatientState) => Promise<T>,
): Promise<T | undefined> {
  return db.transaction(async (tx) => {
    const [patient] = await tx
      .select({ identityComplete })
      .from(users)
      .where(and(eq(users.id, patientId), isNull(users.deactivatedAt)))
      .for('no key update');
    return patient ? work(tx, patient) : undefined;
  });
}

interface ActiveLimits {
  maxActiveBookings: number;
  maxActiveAppointments: number;
  maxActiveExams: number;
}

export function activeLimits(db: Pick<Database, 'select'>): Promise<ActiveLimits> {
  return readSettings(db, {
    maxActiveBookings: settings.maxActiveBookings,
    maxActiveAppointments: settings.maxActiveAppointments,
    maxActiveExams: settings.maxActiveExams,
  });
}

export async function activeFutureCounts(
  db: Pick<Database, 'select'>,
  patientId: string,
  now: Date,
): Promise<Record<BookingKind, number>> {
  const rows = await db
    .select({ kind: bookings.kind, total: count() })
    .from(bookings)
    .where(and(eq(bookings.patientId, patientId), isActiveFuture(now)))
    .groupBy(bookings.kind);
  const totalOf = (kind: BookingKind) => rows.find((row) => row.kind === kind)?.total ?? 0;
  return { appointment: totalOf('appointment'), exam: totalOf('exam') };
}

export async function recordCreated(tx: Transaction, { bookingId, patientId, status, now }: CreatedBooking) {
  await tx.insert(bookingEvents).values({
    bookingId,
    eventType: 'created',
    actorType: 'patient',
    actorUserId: patientId,
    toStatus: status,
    createdAt: now,
  });
}


export async function eventsOf(db: Pick<Database, 'select'>, bookingId: string) {
  const events = await db
    .select({
      type: bookingEvents.eventType,
      actorType: bookingEvents.actorType,
      fromStatus: bookingEvents.fromStatus,
      toStatus: bookingEvents.toStatus,
      fromStartsAt: bookingEvents.fromStartsAt,
      toStartsAt: bookingEvents.toStartsAt,
      createdAt: bookingEvents.createdAt,
    })
    .from(bookingEvents)
    .where(eq(bookingEvents.bookingId, bookingId))
    .orderBy(asc(bookingEvents.createdAt), asc(bookingEvents.id));
  return events.map((event) => ({
    ...event,
    fromStartsAt: isoOrNull(event.fromStartsAt),
    toStartsAt: isoOrNull(event.toStartsAt),
    createdAt: event.createdAt.toISOString(),
  }));
}

async function change(tx: Transaction, { set, where, event }: Change): Promise<ChangedBooking[]> {
  const rows = await tx
    .update(bookings)
    .set(set)
    .where(where)
    .returning({
      id: bookings.id,
      patientId: bookings.patientId,
      doctorId: bookings.doctorId,
      startsAt: bookings.startsAt,
      fromStatus: sql<BookingStatus>`old.status`,
      toStatus: bookings.status,
    });
  if (rows.length > 0) {
    await tx
      .insert(bookingEvents)
      .values(rows.map(({ id, fromStatus, toStatus }) => ({ ...event, bookingId: id, fromStatus, toStatus })));
  }
  return rows.map(({ fromStatus: _fromStatus, toStatus: _toStatus, ...row }) => row);
}

export function cancelActiveFuture(
  tx: Transaction,
  scope: SQL,
  { role, userId, reason = null }: Canceller,
  now: Date,
): Promise<ChangedBooking[]> {
  return change(tx, {
    set: {
      status: 'cancelled',
      cancelledByRole: role,
      cancelledBy: userId,
      cancelledAt: now,
      cancelReason: reason?.text ?? null,
      cancelReasonSourceLocale: reason?.locale ?? null,
      lateCancellation: role === 'patient' ? isLateCancellation(now) : false,
      attendanceConfirmedAt: null,
    },
    where: and(isActiveFuture(now), isNull(bookings.arrivedAt), scope),
    event: { eventType: 'cancelled', actorType: role, actorUserId: userId, createdAt: now },
  });
}

export function confirmPending(tx: Transaction, scope: SQL, doctorId: string, now: Date): Promise<ChangedBooking[]> {
  return change(tx, {
    set: { status: 'confirmed' },
    where: and(eq(bookings.status, 'pending'), gt(bookings.startsAt, now), scope),
    event: { eventType: 'confirmed', actorType: 'doctor', actorUserId: doctorId, createdAt: now },
  });
}

export function confirmAttendance(
  tx: Transaction,
  scope: SQL,
  patientId: string,
  now: Date,
): Promise<ChangedBooking[]> {
  return change(tx, {
    set: { attendanceConfirmedAt: now },
    where: and(futureWith('confirmed', now), isNull(bookings.attendanceConfirmedAt), scope),
    event: { eventType: 'attendance_confirmed', actorType: 'patient', actorUserId: patientId, createdAt: now },
  });
}

export function recordStarted(
  tx: Transaction,
  scope: SQL,
  outcome: Outcome,
  doctorId: string,
  now: Date,
): Promise<ChangedBooking[]> {
  return change(tx, {
    set: { status: outcome },
    where: and(recordable(outcome, now), scope),
    event: { eventType: outcome, actorType: 'doctor', actorUserId: doctorId, createdAt: now },
  });
}

const recordable = (outcome: Outcome, now: Date): SQL | undefined =>
  outcome === 'completed'
    ? and(eq(bookings.status, 'confirmed'), or(lte(bookings.startsAt, now), isNotNull(bookings.startedAt)))
    : and(isAwaitingRecord(now), isNull(bookings.arrivedAt));

export const arrivalOpen = (now: Date): SQL | undefined =>
  and(
    startsWithin(dayRangeIn(CLINIC_TIME_ZONE, now)),
    lte(bookings.startsAt, new Date(now.getTime() + ARRIVAL_WINDOW_MINUTES * MINUTE)),
  );

const visitSteps: Record<VisitStep, (now: Date) => { set: PgUpdateSetSource<typeof bookings>; where: SQL | undefined }> = {
  arrived: (now) => ({ set: { arrivedAt: now }, where: and(isNull(bookings.arrivedAt), arrivalOpen(now)) }),
  arrival_undone: () => ({
    set: { arrivedAt: null },
    where: and(isNotNull(bookings.arrivedAt), isNull(bookings.startedAt)),
  }),
  started: (now) => ({
    set: { startedAt: now },
    where: and(isNotNull(bookings.arrivedAt), isNull(bookings.startedAt)),
  }),
};

export function stepVisit(
  tx: Transaction,
  scope: SQL,
  step: VisitStep,
  doctorId: string,
  now: Date,
): Promise<ChangedBooking[]> {
  const { set, where } = visitSteps[step](now);
  return change(tx, {
    set,
    where: and(eq(bookings.kind, 'appointment'), eq(bookings.status, 'confirmed'), where, scope),
    event: { eventType: step, actorType: 'doctor', actorUserId: doctorId, createdAt: now },
  });
}

export function expirePending(tx: Transaction, now: Date): Promise<ChangedBooking[]> {
  return change(tx, {
    set: { status: 'expired' },
    where: and(eq(bookings.status, 'pending'), lte(bookings.startsAt, now)),
    event: { eventType: 'expired', actorType: 'system', actorUserId: null, createdAt: now },
  });
}

function completeConfirmed(tx: Transaction, where: SQL | undefined, now: Date): Promise<ChangedBooking[]> {
  return change(tx, {
    set: { status: 'completed' },
    where: and(eq(bookings.status, 'confirmed'), where),
    event: { eventType: 'completed', actorType: 'system', actorUserId: null, createdAt: now },
  });
}

export function recordResult(tx: Transaction, examId: string, now: Date): Promise<ChangedBooking[]> {
  return change(tx, {
    set: { status: 'completed' },
    where: and(eq(bookings.id, examId), eq(bookings.kind, 'exam')),
    event: { eventType: 'result_received', actorType: 'integration', actorUserId: null, createdAt: now },
  });
}

export function completeEndedExams(tx: Transaction, now: Date): Promise<ChangedBooking[]> {
  return completeConfirmed(
    tx,
    and(eq(bookings.kind, 'exam'), lte(bookings.startsAt, now), lte(bookings.endsAt, now)),
    now,
  );
}

export async function lockSeen(tx: Transaction, patientId: string, seen: SeenBooking) {
  const [row] = await tx
    .select({
      id: bookings.id,
      kind: bookings.kind,
      status: bookings.status,
      startsAt: bookings.startsAt,
      rescheduleCount: bookings.rescheduleCount,
      attendanceConfirmedAt: bookings.attendanceConfirmedAt,
      arrivedAt: bookings.arrivedAt,
      lane: bookings.lane,
    })
    .from(bookings)
    .where(seenBy(patientId, 'patient', seen))
    .for('no key update');
  return row;
}

export type LockedBooking = NonNullable<Awaited<ReturnType<typeof lockSeen>>>;

export async function moveBooking(
  tx: Transaction,
  booking: LockedBooking,
  move: Move,
  patientId: string,
  now: Date,
): Promise<ChangedBooking | undefined> {
  await tx
    .update(attendanceTokens)
    .set({ usedAt: now })
    .where(and(eq(attendanceTokens.bookingId, booking.id), isNull(attendanceTokens.usedAt)));
  const [moved] = await change(tx, {
    set: { ...move, remindedAt: null, attendanceConfirmedAt: null, rescheduleCount: sql`${bookings.rescheduleCount} + 1` },
    where: and(eq(bookings.id, booking.id), isNull(bookings.arrivedAt)),
    event: {
      eventType: 'rescheduled',
      actorType: 'patient',
      actorUserId: patientId,
      createdAt: now,
      fromStartsAt: booking.startsAt,
      toStartsAt: move.startsAt,
    },
  });
  return moved;
}
