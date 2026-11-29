import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import { alias, type AnyPgColumn } from 'drizzle-orm/pg-core';
import type { Transaction } from '../../database/pg-client.js';
import { bookings, effectiveStatus, type VisitType } from '../../database/schema/bookings.js';
import { examTypes, specialties, units } from '../../database/schema/catalog.js';
import { examResults, examResultVersions } from '../../database/schema/exam-results.js';
import { healthMetrics } from '../../database/schema/health-metrics.js';
import { users } from '../../database/schema/users.js';
import type { Locale } from '../../lib/locale.js';
import { isoOrNull } from '../../lib/time.js';
import { metricColumns } from '../appointments/appointments.repository.js';
import { cancellationColumns, cancellationOf, hasResult } from '../bookings/bookings.repository.js';
import { catalogName } from '../catalog/catalog.names.js';
import type { FreeText } from '../content-translations/content-translations.free-text.js';
import { timelineTypes, type EntryOf, type TimelineEntry, type TimelineType } from './patient-chart.model.js';

export interface TimelineCursor {
  at: string;
  type: TimelineType;
  key: string;
}

export interface TimelineScope {
  tx: Transaction;
  patientId: string;
  doctorId: string;
  now: Date;
  locale: Locale;
  after: TimelineCursor | undefined;
  limit: number;
}

export interface TimelineRow<E extends TimelineEntry = TimelineEntry> {
  entry: E;
  cursor: TimelineCursor;
  text?: { source: FreeText; apply: (text: string | null) => E };
}

export interface TimelineProvider<T extends TimelineType = TimelineType> {
  type: T;
  read(scope: TimelineScope): Promise<TimelineRow<EntryOf<T>>[]>;
}

const AT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const KEY_PATTERN = /^[0-9a-z.-]{1,80}$/;

const rankOf = (type: TimelineType) => timelineTypes.indexOf(type);

const isType = (value: unknown): value is TimelineType => timelineTypes.some((type) => type === value);

export function encodeCursor({ at, type, key }: TimelineCursor): string {
  return Buffer.from(JSON.stringify([at, type, key])).toString('base64url');
}

export function decodeCursor(value: string): TimelineCursor | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed) || parsed.length !== 3) return undefined;
  const [at, type, key] = parsed as unknown[];
  if (typeof at !== 'string' || !AT_PATTERN.test(at) || Number.isNaN(Date.parse(at))) return undefined;
  if (!isType(type) || typeof key !== 'string' || !KEY_PATTERN.test(key)) return undefined;
  return { at, type, key };
}

const atKeyOf = (at: AnyPgColumn) =>
  sql<string>`to_char(${at} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

function afterCursor(type: TimelineType, at: AnyPgColumn, key: SQL, cursor: TimelineCursor | undefined) {
  if (!cursor) return undefined;
  const cursorAt = sql`${cursor.at}::timestamptz`;
  const rank = rankOf(type);
  const cursorRank = rankOf(cursor.type);
  if (rank > cursorRank) return sql`${at} <= ${cursorAt}`;
  if (rank < cursorRank) return sql`${at} < ${cursorAt}`;
  return sql`(${at}, ${key}) < (${cursorAt}, ${cursor.key} collate "C")`;
}

function ordered(type: TimelineType, at: AnyPgColumn, key: SQL, cursor: TimelineCursor | undefined) {
  return {
    sortColumns: { atKey: atKeyOf(at), key: sql<string>`${key}` },
    after: afterCursor(type, at, key, cursor),
    orderBy: [desc(at), sql`${key} desc`] as const,
  };
}

const idKey = (column: AnyPgColumn) => sql`${column}::text collate "C"`;

const cursorOf = (type: TimelineType, row: { atKey: string; key: string }): TimelineCursor => ({
  at: row.atKey,
  type,
  key: row.key,
});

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
          text: {
            source: {
              entity: 'booking' as const,
              id: row.id,
              field: 'cancel_reason',
              text: entry.cancellation.reason,
              sourceLocale: cancellation.reasonLocale,
              protectedTerms: [row.doctor.fullName],
            },
            apply: (reason: string | null): EntryOf<'appointment'> => ({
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

type AnyProvider = { [T in TimelineType]: TimelineProvider<T> }[TimelineType];

export const timelineProviders: readonly AnyProvider[] = [appointmentProvider, examProvider, resultProvider, metricProvider];

function compare(a: TimelineCursor, b: TimelineCursor): number {
  if (a.at !== b.at) return a.at < b.at ? 1 : -1;
  const rank = rankOf(a.type) - rankOf(b.type);
  if (rank !== 0) return rank;
  return a.key < b.key ? 1 : a.key > b.key ? -1 : 0;
}

export async function readTimeline(scope: Omit<TimelineScope, 'limit'>, limit: number) {
  const found: TimelineRow[] = [];
  for (const provider of timelineProviders) found.push(...(await provider.read({ ...scope, limit: limit + 1 })));
  const merged = found.sort((a, b) => compare(a.cursor, b.cursor));
  const rows = merged.slice(0, limit);
  const last = rows.at(-1);
  return { rows, nextCursor: merged.length > limit && last ? encodeCursor(last.cursor) : null };
}
