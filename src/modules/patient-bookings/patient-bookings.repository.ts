import { and, asc, desc, eq, isNotNull, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { readSnapshot, type Database, type Transaction } from '../../database/pg-client.js';
import {
  bookings,
  effectiveStatus,
  isActiveFuture,
  notActiveFuture,
  type VisitType,
} from '../../database/schema/bookings.js';
import { examTypes, specialties, units } from '../../database/schema/catalog.js';
import { healthMetrics } from '../../database/schema/health-metrics.js';
import { users } from '../../database/schema/users.js';
import { visitRatings } from '../../database/schema/visit-ratings.js';
import type { Locale } from '../../lib/locale.js';
import { pageOf } from '../../lib/pagination.js';
import { latestMetrics } from '../appointments/appointments.repository.js';
import type { Untranslated } from '../bookings/bookings.texts.js';
import {
  actionsAt,
  bookingColumns,
  countWhere,
  hasResult,
  splitActions,
  viewOf,
} from '../bookings/bookings.repository.js';
import { catalogName } from '../catalog/catalog.names.js';
import { MAX_PENDING_RATINGS } from '../visit-ratings/visit-ratings.model.js';
import {
  isRatable,
  ratedColumns,
  ratingStateOf,
  type RatingComment,
} from '../visit-ratings/visit-ratings.repository.js';
import type {
  BookingScope,
  PatientBookingPage,
  PatientBookingsQuery,
  PatientMetrics,
} from './patient-bookings.model.js';

const doctorUsers = alias(users, 'doctor_users');

export type RatedBooking = Untranslated<PatientBookingPage['items'][number]> & { comment: RatingComment };

export type RatedPage<P extends { items: unknown[] }> = Omit<P, 'items'> & { items: RatedBooking[] };

const scopes: Record<BookingScope, (now: Date) => { where: SQL; order: SQL }> = {
  upcoming: (now: Date) => ({ where: isActiveFuture(now), order: asc(bookings.startsAt) }),
  past: (now: Date) => ({ where: notActiveFuture(now), order: desc(bookings.startsAt) }),
};

async function countsOf(tx: Transaction, patientId: string, now: Date) {
  const [row] = await tx
    .select({ upcoming: countWhere(scopes.upcoming(now).where), past: countWhere(scopes.past(now).where) })
    .from(bookings)
    .where(eq(bookings.patientId, patientId));
  return row ?? { upcoming: 0, past: 0 };
}

function selectBookings(tx: Transaction, where: SQL | undefined, order: SQL, now: Date, locale: Locale) {
  return tx
    .select({
      ...bookingColumns(now, locale),
      kind: bookings.kind,
      visitType: sql<VisitType | null>`${bookings.visitType}`,
      doctor: { id: doctorUsers.id, fullName: doctorUsers.fullName },
      examType: { id: examTypes.id, name: catalogName('exam_type', locale) },
      publicCode: bookings.publicCode,
      hasResult,
      rescheduleCount: bookings.rescheduleCount,
      ...ratedColumns,
    })
    .from(bookings)
    .innerJoin(units, eq(units.id, bookings.unitId))
    .leftJoin(doctorUsers, eq(doctorUsers.id, bookings.doctorId))
    .leftJoin(specialties, eq(specialties.id, bookings.specialtyId))
    .leftJoin(examTypes, eq(examTypes.id, bookings.examTypeId))
    .leftJoin(visitRatings, eq(visitRatings.bookingId, bookings.id))
    .where(where)
    .orderBy(order, asc(bookings.id))
    .$dynamic();
}

type BookingRow = Awaited<ReturnType<typeof selectBookings>>[number];

async function viewsOf(tx: Transaction, rows: BookingRow[], now: Date): Promise<RatedBooking[]> {
  const actionsOf = await actionsAt(tx, now);
  return rows.map((row) => {
    const { view, actions } = splitActions(row, row.kind, actionsOf);
    const { completedAt: _completedAt, rating: _rating, ...shown } = view;
    const { booking, locales } = viewOf(shown);
    const { state, comment } = ratingStateOf(row, now);
    return {
      booking: { ...booking, actions, ...state },
      locales,
      names: [row.doctor?.fullName],
      comment: { id: row.id, ...comment },
    };
  });
}

export class PatientBookingsRepository {
  constructor(private readonly db: Database) {}

  page(
    patientId: string,
    query: PatientBookingsQuery,
    now: Date,
    locale: Locale,
  ): Promise<RatedPage<PatientBookingPage>> {
    const { scope, kind, status, ...pagination } = query;
    const { where: inScope, order } = scopes[scope](now);
    const where = and(
      eq(bookings.patientId, patientId),
      inScope,
      kind && eq(bookings.kind, kind),
      status && eq(effectiveStatus(now), status),
    );
    return this.db.transaction(async (tx) => {
      const page = await pageOf(selectBookings(tx, where, order, now, locale), pagination, () =>
        tx.$count(bookings, where),
      );
      return {
        ...page,
        items: await viewsOf(tx, page.items, now),
        counts: await countsOf(tx, patientId, now),
      };
    }, readSnapshot);
  }

  toRate(patientId: string, now: Date, locale: Locale): Promise<RatedBooking[]> {
    return this.db.transaction(async (tx) => {
      const where = and(eq(bookings.patientId, patientId), isRatable(now));
      const rows = await selectBookings(tx, where, desc(bookings.startsAt), now, locale).limit(MAX_PENDING_RATINGS);
      return viewsOf(tx, rows, now);
    }, readSnapshot);
  }

  metrics(patientId: string): Promise<PatientMetrics> {
    return this.db.transaction(async (tx) => {
      const ofPatient = eq(bookings.patientId, patientId);
      const pressure = await latestMetrics(tx, and(ofPatient, isNotNull(healthMetrics.systolic)));
      const weight = await latestMetrics(tx, and(ofPatient, isNotNull(healthMetrics.weightKg)));
      const { systolic, diastolic } = pressure ?? {};
      return {
        bloodPressure:
          pressure && systolic != null && diastolic != null
            ? { systolic, diastolic, recordedAt: pressure.recordedAt }
            : null,
        weight: weight?.weightKg != null ? { kg: weight.weightKg, recordedAt: weight.recordedAt } : null,
      };
    }, readSnapshot);
  }
}
