import { and, eq, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { bookings, effectiveStatus, type VisitType } from '../../database/schema/bookings.js';
import { examTypes, specialties, units } from '../../database/schema/catalog.js';
import { examResults, examResultVersions } from '../../database/schema/exam-results.js';
import { healthMetrics } from '../../database/schema/health-metrics.js';
import { users } from '../../database/schema/users.js';
import { isoOrNull } from '../../lib/time.js';
import { metricColumns } from '../appointments/appointments.repository.js';
import { cancellationColumns, cancellationOf, hasResult } from '../bookings/bookings.repository.js';
import { catalogName } from '../catalog/catalog.names.js';
import { careRecordProviders } from './patient-chart.care-records.js';
import type { EntryOf } from './patient-chart.model.js';
import {
  compare,
  cursorOf,
  encodeCursor,
  idKey,
  ordered,
  type AnyProvider,
  type TimelineProvider,
  type TimelineRow,
  type TimelineScope,
} from './patient-chart.keyset.js';

const timelineDoctors = alias(users, 'timeline_doctors');

const appointmentProvider: TimelineProvider<'appointment'> = {
  type: 'appointment',
  async read({ tx, patientId, doctorId, now, locale, after, limit }) {
    const { sortColumns, after: afterWhere, orderBy } = ordered('appointment', bookings.startsAt, idKey(bookings.id), after);
    const rows = await tx
      .select({
        ...sortColumns,
        id: bookings.id,
        at: bookings.startsAt,
        status: effectiveStatus(now),
        visitType: sql<VisitType>`${bookings.visitType}`,
        specialty: { id: specialties.id, name: catalogName('specialty', locale) },
        doctor: { id: timelineDoctors.id, fullName: timelineDoctors.fullName },
        cancellation: cancellationColumns,
        attendanceConfirmedAt: bookings.attendanceConfirmedAt,
      })
      .from(bookings)
      .innerJoin(specialties, eq(specialties.id, bookings.specialtyId))
      .innerJoin(timelineDoctors, eq(timelineDoctors.id, bookings.doctorId))
      .where(and(eq(bookings.patientId, patientId), eq(bookings.kind, 'appointment'), afterWhere))
      .orderBy(...orderBy)
      .limit(limit);
    return rows.map(({ atKey, key, at, cancellation, attendanceConfirmedAt, ...row }) => {
      const own = row.doctor.id === doctorId;
      const entry: EntryOf<'appointment'> = {
        type: 'appointment',
        ...row,
        at: at.toISOString(),
        own,
        attendanceConfirmedAt: isoOrNull(attendanceConfirmedAt),
        cancellation: own ? cancellationOf(cancellation) : null,
      };
      return {
        entry,
        cursor: cursorOf('appointment', { atKey, key }),
        ...(entry.cancellation?.reason && {
          texts: {
            sources: [
              {
              entity: 'booking' as const,
              id: row.id,
              field: 'cancel_reason',
              text: entry.cancellation.reason,
              sourceLocale: cancellation.reasonLocale,
                protectedTerms: [row.doctor.fullName],
              },
            ],
            apply: ([reason = null]: readonly (string | null)[]): EntryOf<'appointment'> => ({
              ...entry,
              cancellation: entry.cancellation && { ...entry.cancellation, reason },
            }),
          },
        }),
      };
    });
  },
};

const examProvider: TimelineProvider<'exam'> = {
  type: 'exam',
  async read({ tx, patientId, now, locale, after, limit }) {
    const { sortColumns, after: afterWhere, orderBy } = ordered('exam', bookings.startsAt, idKey(bookings.id), after);
    const rows = await tx
      .select({
        ...sortColumns,
        id: bookings.id,
        at: bookings.startsAt,
        status: effectiveStatus(now),
        examType: { id: examTypes.id, name: catalogName('exam_type', locale), kind: examTypes.kind },
        unit: { id: units.id, name: catalogName('unit', locale) },
        hasResult,
      })
      .from(bookings)
      .innerJoin(examTypes, eq(examTypes.id, bookings.examTypeId))
      .innerJoin(units, eq(units.id, bookings.unitId))
      .where(and(eq(bookings.patientId, patientId), eq(bookings.kind, 'exam'), afterWhere))
      .orderBy(...orderBy)
      .limit(limit);
    return rows.map(({ atKey, key, at, ...row }) => ({
      entry: { type: 'exam' as const, ...row, at: at.toISOString() },
      cursor: cursorOf('exam', { atKey, key }),
    }));
  },
};

const resultProvider: TimelineProvider<'result'> = {
  type: 'result',
  async read({ tx, patientId, locale, after, limit }) {
    const versionKey = sql`(${examResultVersions.resultId}::text || '.' || lpad(${examResultVersions.version}::text, 10, '0')) collate "C"`;
    const { sortColumns, after: afterWhere, orderBy } = ordered('result', examResultVersions.receivedAt, versionKey, after);
    const rows = await tx
      .select({
        ...sortColumns,
        at: examResultVersions.receivedAt,
        examId: bookings.id,
        examType: { id: examTypes.id, name: catalogName('exam_type', locale), kind: examTypes.kind },
        version: examResultVersions.version,
        status: examResultVersions.status,
      })
      .from(examResultVersions)
      .innerJoin(examResults, eq(examResults.id, examResultVersions.resultId))
      .innerJoin(bookings, eq(bookings.id, examResults.bookingId))
      .innerJoin(examTypes, eq(examTypes.id, bookings.examTypeId))
      .where(and(eq(bookings.patientId, patientId), afterWhere))
      .orderBy(...orderBy)
      .limit(limit);
    return rows.map(({ atKey, key, at, status, ...row }) => ({
      entry: { type: 'result' as const, id: key, ...row, at: at.toISOString(), amended: status === 'amended' },
      cursor: cursorOf('result', { atKey, key }),
    }));
  },
};

const metricProvider: TimelineProvider<'metric'> = {
  type: 'metric',
  async read({ tx, patientId, after, limit }) {
    const { sortColumns, after: afterWhere, orderBy } = ordered(
      'metric',
      healthMetrics.recordedAt,
      idKey(healthMetrics.bookingId),
      after,
    );
    const rows = await tx
      .select({
        ...sortColumns,
        at: healthMetrics.recordedAt,
        appointmentId: healthMetrics.bookingId,
        systolic: metricColumns.systolic,
        diastolic: metricColumns.diastolic,
        weightKg: metricColumns.weightKg,
      })
      .from(healthMetrics)
      .innerJoin(bookings, eq(bookings.id, healthMetrics.bookingId))
      .where(and(eq(bookings.patientId, patientId), afterWhere))
      .orderBy(...orderBy)
      .limit(limit);
    return rows.map(({ atKey, key, at, ...row }) => ({
      entry: { type: 'metric' as const, id: row.appointmentId, ...row, at: at.toISOString() },
      cursor: cursorOf('metric', { atKey, key }),
    }));
  },
};

export const timelineProviders: readonly AnyProvider[] = [
  appointmentProvider,
  examProvider,
  resultProvider,
  metricProvider,
  ...careRecordProviders,
];

export async function readTimeline(scope: Omit<TimelineScope, 'limit'>, limit: number) {
  const found: TimelineRow[] = [];
  for (const provider of timelineProviders) found.push(...(await provider.read({ ...scope, limit: limit + 1 })));
  const merged = found.sort((a, b) => compare(a.cursor, b.cursor));
  const rows = merged.slice(0, limit);
  const last = rows.at(-1);
  return { rows, nextCursor: merged.length > limit && last ? encodeCursor(last.cursor) : null };
}
