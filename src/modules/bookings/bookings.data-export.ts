import { asc, eq, inArray } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { bookingEvents, bookings } from '../../database/schema/bookings.js';
import { examTypes, specialties, units } from '../../database/schema/catalog.js';
import { healthMetrics } from '../../database/schema/health-metrics.js';
import { users } from '../../database/schema/users.js';
import type { DataExportSection } from '../../lib/data-export.js';
import { catalogName } from '../catalog/catalog.names.js';

const doctorUsers = alias(users, 'doctor_users');

export const bookingsDataExport: DataExportSection = {
  key: 'bookings',
  collect: async (tx, { userId, locale }) => {
    const rows = await tx
      .select({
        id: bookings.id,
        kind: bookings.kind,
        status: bookings.status,
        startsAt: bookings.startsAt,
        endsAt: bookings.endsAt,
        visitType: bookings.visitType,
        publicCode: bookings.publicCode,
        specialty: catalogName('specialty', locale),
        examType: catalogName('exam_type', locale),
        unit: catalogName('unit', locale),
        doctorName: doctorUsers.fullName,
        notes: bookings.notes,
        rescheduleCount: bookings.rescheduleCount,
        attendanceConfirmedAt: bookings.attendanceConfirmedAt,
        cancelledByRole: bookings.cancelledByRole,
        cancelReason: bookings.cancelReason,
        lateCancellation: bookings.lateCancellation,
        cancelledAt: bookings.cancelledAt,
        createdAt: bookings.createdAt,
      })
      .from(bookings)
      .innerJoin(units, eq(units.id, bookings.unitId))
      .leftJoin(specialties, eq(specialties.id, bookings.specialtyId))
      .leftJoin(examTypes, eq(examTypes.id, bookings.examTypeId))
      .leftJoin(doctorUsers, eq(doctorUsers.id, bookings.doctorId))
      .where(eq(bookings.patientId, userId))
      .orderBy(asc(bookings.startsAt), asc(bookings.id));
    if (rows.length === 0) return [];
    const events = await tx
      .select({
        bookingId: bookingEvents.bookingId,
        eventType: bookingEvents.eventType,
        actorType: bookingEvents.actorType,
        fromStatus: bookingEvents.fromStatus,
        toStatus: bookingEvents.toStatus,
        fromStartsAt: bookingEvents.fromStartsAt,
        toStartsAt: bookingEvents.toStartsAt,
        createdAt: bookingEvents.createdAt,
      })
      .from(bookingEvents)
      .where(
        inArray(
          bookingEvents.bookingId,
          rows.map(({ id }) => id),
        ),
      )
      .orderBy(asc(bookingEvents.createdAt), asc(bookingEvents.id));
    return rows.map((row) => ({
      ...row,
      events: events.filter(({ bookingId }) => bookingId === row.id).map(({ bookingId: _id, ...event }) => event),
    }));
  },
};

export const healthMetricsDataExport: DataExportSection = {
  key: 'healthMetrics',
  collect: async (tx, { userId }) => {
    const rows = await tx
      .select({
        bookingId: healthMetrics.bookingId,
        systolic: healthMetrics.systolic,
        diastolic: healthMetrics.diastolic,
        weightKg: healthMetrics.weightKg,
        recordedAt: healthMetrics.recordedAt,
      })
      .from(healthMetrics)
      .innerJoin(bookings, eq(bookings.id, healthMetrics.bookingId))
      .where(eq(bookings.patientId, userId))
      .orderBy(asc(healthMetrics.recordedAt));
    return rows.map(({ weightKg, ...row }) => ({ ...row, weightKg: weightKg === null ? null : Number(weightKg) }));
  },
};
