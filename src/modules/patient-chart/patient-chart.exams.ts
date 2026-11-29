import { and, eq, ne, notExists, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { bookings, type BookingStatus } from '../../database/schema/bookings.js';
import { examTypes, units } from '../../database/schema/catalog.js';
import { examResults } from '../../database/schema/exam-results.js';
import { users } from '../../database/schema/users.js';
import { examRequests } from '../../database/schema/visit-records.js';
import { hasResult } from '../bookings/bookings.repository.js';
import { catalogName } from '../catalog/catalog.names.js';
import { EXAM_REOPENED_BY, requestNoteText, statusOf } from '../visit-records/visit-records.repository.js';
import { cursorOf, idKey, ordered, pageOf, type ChartRow, type ChartScope } from './patient-chart.keyset.js';
import type { ChartExam, ExamFilter } from './patient-chart.model.js';
import { latestResults } from './patient-chart.results.js';

type Progress = ChartExam['progress'];

const requestDoctors = alias(users, 'request_doctors');
const requestVisits = alias(bookings, 'request_visits');
const requestedExams = alias(bookings, 'requested_exams');

const visibleRequest = ({ mayReadRecords, doctorId }: ChartScope) =>
  mayReadRecords ? undefined : eq(requestVisits.doctorId, doctorId);

const requestProgress = (now: Date) =>
  sql<Progress>`case when ${statusOf(examRequests.fulfilledBookingId, EXAM_REOPENED_BY, now)} = 'requested' then 'requested' when exists (select 1 from ${examResults} where ${examResults.bookingId} = ${examRequests.fulfilledBookingId}) then 'resulted' else 'scheduled' end`;

const bookingProgress = sql<Progress>`case when ${hasResult} then 'resulted' else 'scheduled' end`;

const withProgress = (progress: ReturnType<typeof requestProgress>, status: ExamFilter) =>
  status === 'all' ? undefined : sql`${progress} = ${status}`;

async function requestRows(scope: ChartScope, status: ExamFilter) {
  const { tx, patientId, doctorId, now, locale, after, limit } = scope;
  const progress = requestProgress(now);
  const { sortColumns, after: afterWhere, orderBy } = ordered(examRequests.createdAt, idKey(examRequests.id, 'r.'), after);
  const rows = await tx
    .select({
      ...sortColumns,
      id: examRequests.id,
      at: examRequests.createdAt,
      progress,
      examType: { id: examTypes.id, name: catalogName('exam_type', locale), kind: examTypes.kind },
      appointmentId: examRequests.bookingId,
      doctor: { id: requestDoctors.id, fullName: requestDoctors.fullName },
      note: examRequests.note,
      noteLocale: examRequests.noteSourceLocale,
      examId: requestedExams.id,
      examStartsAt: requestedExams.startsAt,
      examStatus: sql<BookingStatus | null>`${requestedExams.status}`,
      unitId: units.id,
      unitName: sql<string | null>`${catalogName('unit', locale)}`,
    })
    .from(examRequests)
    .innerJoin(requestVisits, eq(requestVisits.id, examRequests.bookingId))
    .innerJoin(requestDoctors, eq(requestDoctors.id, requestVisits.doctorId))
    .innerJoin(examTypes, eq(examTypes.id, examRequests.examTypeId))
    .leftJoin(requestedExams, eq(requestedExams.id, examRequests.fulfilledBookingId))
    .leftJoin(units, eq(units.id, requestedExams.unitId))
    .where(and(eq(examRequests.patientId, patientId), visibleRequest(scope), withProgress(progress, status), afterWhere))
    .orderBy(...orderBy)
    .limit(limit + 1);
  return rows.map(({ atKey, key, at, appointmentId, doctor, note, noteLocale, examId, examStartsAt, examStatus, unitId, unitName, ...row }) => ({
    cursor: cursorOf({ atKey, key }),
    examId: row.progress === 'requested' ? null : examId,
    entry: {
      ...row,
      at: at.toISOString(),
      request: { appointmentId, doctor, own: doctor.id === doctorId, note },
      booking:
        row.progress !== 'requested' && examId && examStartsAt && examStatus && unitId && unitName
          ? { id: examId, startsAt: examStartsAt.toISOString(), status: examStatus, unit: { id: unitId, name: unitName } }
          : null,
      result: null,
    } satisfies ChartExam,
    texts: { sources: [requestNoteText('exam_request', row.id, note, noteLocale)] },
  }));
}

const fulfilsVisibleRequest = (scope: ChartScope) =>
  scope.tx
    .select({ id: examRequests.id })
    .from(examRequests)
    .innerJoin(requestVisits, eq(requestVisits.id, examRequests.bookingId))
    .where(and(eq(examRequests.fulfilledBookingId, bookings.id), visibleRequest(scope)));

async function bookingRows(scope: ChartScope, status: ExamFilter) {
  if (status === 'requested') return [];
  const { tx, patientId, locale, after, limit } = scope;
  const { sortColumns, after: afterWhere, orderBy } = ordered(bookings.startsAt, idKey(bookings.id, 'b.'), after);
  const rows = await tx
    .select({
      ...sortColumns,
      id: bookings.id,
      at: bookings.startsAt,
      progress: bookingProgress,
      examType: { id: examTypes.id, name: catalogName('exam_type', locale), kind: examTypes.kind },
      status: sql<BookingStatus>`${bookings.status}`,
      unit: { id: units.id, name: catalogName('unit', locale) },
    })
    .from(bookings)
    .innerJoin(examTypes, eq(examTypes.id, bookings.examTypeId))
    .innerJoin(units, eq(units.id, bookings.unitId))
    .where(
      and(
        eq(bookings.patientId, patientId),
        eq(bookings.kind, 'exam'),
        ne(bookings.status, 'cancelled'),
        notExists(fulfilsVisibleRequest(scope)),
        withProgress(bookingProgress, status),
        afterWhere,
      ),
    )
    .orderBy(...orderBy)
    .limit(limit + 1);
  return rows.map(({ atKey, key, at, status: bookingStatus, unit, ...row }) => ({
    cursor: cursorOf({ atKey, key }),
    examId: row.id,
    entry: {
      ...row,
      at: at.toISOString(),
      request: null,
      booking: { id: row.id, startsAt: at.toISOString(), status: bookingStatus, unit },
      result: null,
    } satisfies ChartExam,
  }));
}

export async function readExams(scope: ChartScope, status: ExamFilter) {
  const found = [...(await requestRows(scope, status)), ...(await bookingRows(scope, status))];
  const page = pageOf(found, scope.limit);
  const results = await latestResults(
    scope.tx,
    page.rows.flatMap((row) => (row.examId ? [row.examId] : [])),
  );
  const rows = page.rows.map((row): ChartRow<ChartExam> => {
    const entry = { ...row.entry, result: (row.examId && results.get(row.examId)) || null };
    const sources = 'texts' in row ? row.texts.sources : [];
    return {
      entry,
      cursor: row.cursor,
      ...(entry.request && {
        texts: {
          sources,
          apply: ([note = null]) => ({ ...entry, request: entry.request && { ...entry.request, note } }),
        },
      }),
    };
  });
  return { rows, nextCursor: page.nextCursor };
}
