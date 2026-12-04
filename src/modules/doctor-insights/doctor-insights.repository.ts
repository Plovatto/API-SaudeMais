import { and, eq, inArray, min, ne, notInArray, sql, type SQLWrapper } from 'drizzle-orm';
import { readSnapshot, type Database, type Transaction } from '../../database/pg-client.js';
import { bookingEvents, bookings, effectiveStatus, isAwaitingRecord } from '../../database/schema/bookings.js';
import { CLINIC_TIME_ZONE, DAY, type DayRange } from '../../lib/time.js';
import { slotDays } from '../../lib/time-slots.js';
import { countWhere, startsWithin } from '../bookings/bookings.repository.js';
import { blockedDatesFrom } from '../doctor-schedule/doctor-schedule.repository.js';
import { slotContext } from '../doctors/doctors.repository.js';
import { closedDatesFrom } from '../unit-closures/unit-closures.availability.js';

export interface InsightRange extends DayRange {
  from: string;
  to: string;
}

const localDay = (column: SQLWrapper) =>
  sql<string>`((${column}) at time zone ${CLINIC_TIME_ZONE})::date::text`;

const cancelledBy = (role: 'patient' | 'doctor') =>
  countWhere(and(eq(bookings.status, 'cancelled'), eq(bookings.cancelledByRole, role)));

const ofDoctorWithin = (doctorId: string, range: DayRange) =>
  and(eq(bookings.doctorId, doctorId), eq(bookings.kind, 'appointment'), startsWithin(range));

function dailyCounts(tx: Transaction, doctorId: string, range: DayRange, now: Date) {
  const status = effectiveStatus(now);
  return tx
    .select({
      day: localDay(bookings.startsAt),
      total: countWhere(ne(status, 'expired')),
      completed: countWhere(eq(bookings.status, 'completed')),
      noShow: countWhere(eq(bookings.status, 'no_show')),
      awaitingRecord: countWhere(isAwaitingRecord(now)),
      cancelled: countWhere(eq(bookings.status, 'cancelled')),
      cancelledByPatient: cancelledBy('patient'),
      cancelledByDoctor: cancelledBy('doctor'),
      booked: countWhere(notInArray(status, ['cancelled', 'expired'])),
    })
    .from(bookings)
    .where(ofDoctorWithin(doctorId, range))
    .groupBy(sql`1`);
}

async function confirmations(tx: Transaction, doctorId: string, range: DayRange) {
  const firstAt = (type: 'created' | 'confirmed') =>
    sql`(select min(${bookingEvents.createdAt}) from ${bookingEvents} where ${bookingEvents.bookingId} = ${bookings.id} and ${bookingEvents.eventType} = ${type})`;
  const rows = await tx
    .select({
      day: localDay(bookings.startsAt),
      hours: sql<number | null>`extract(epoch from ${firstAt('confirmed')} - ${firstAt('created')}) / 3600`.mapWith(Number),
    })
    .from(bookings)
    .where(ofDoctorWithin(doctorId, range));
  return rows.flatMap(({ day, hours }) => (hours !== null && hours >= 0 ? [{ day, hours }] : []));
}

const completedOf = (doctorId: string) =>
  and(eq(bookings.doctorId, doctorId), eq(bookings.kind, 'appointment'), eq(bookings.status, 'completed'));

async function completedVisits(tx: Transaction, doctorId: string, range: DayRange) {
  const visits = await tx
    .select({ day: localDay(bookings.startsAt), patientId: bookings.patientId })
    .from(bookings)
    .where(and(completedOf(doctorId), startsWithin(range)));
  const patientIds = [...new Set(visits.map(({ patientId }) => patientId))];
  if (patientIds.length === 0) return [];
  const firsts = await tx
    .select({ patientId: bookings.patientId, firstDay: localDay(min(bookings.startsAt)) })
    .from(bookings)
    .where(and(completedOf(doctorId), inArray(bookings.patientId, patientIds)))
    .groupBy(bookings.patientId);
  const firstDays = new Map(firsts.map(({ patientId, firstDay }) => [patientId, firstDay]));
  return visits.map(({ day, patientId }) => ({ day, patientId, firstDay: firstDays.get(patientId) ?? day }));
}

async function offeredSlots(tx: Transaction, doctorId: string, range: InsightRange) {
  const context = await slotContext(tx, doctorId, range.start);
  if (!context) return new Map<string, number>();
  const days = slotDays({
    ...context,
    minLeadMinutes: 0,
    bookingHorizonDays: Math.ceil((range.end.getTime() - range.start.getTime()) / DAY) + 1,
    blockedDates: [
      ...(await blockedDatesFrom(tx, doctorId, range)),
      ...(await closedDatesFrom(tx, context.unitId, range)),
    ],
    now: range.start,
    from: range.from,
    to: range.to,
    timeZone: CLINIC_TIME_ZONE,
    busy: [],
  });
  return new Map(days.map(({ date, slots }) => [date, slots.length]));
}

export class DoctorInsightsRepository {
  constructor(private readonly db: Database) {}

  read(doctorId: string, range: InsightRange, now: Date) {
    return this.db.transaction(
      async (tx) => ({
        counts: await dailyCounts(tx, doctorId, range, now),
        confirmations: await confirmations(tx, doctorId, range),
        visits: await completedVisits(tx, doctorId, range),
        offered: await offeredSlots(tx, doctorId, range),
      }),
      readSnapshot,
    );
  }
}
