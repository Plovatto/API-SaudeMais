import { and, asc, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { bookings, effectiveStatus, type VisitType } from '../../database/schema/bookings.js';
import { examTypes, specialties, units } from '../../database/schema/catalog.js';
import { clinicalDocuments } from '../../database/schema/clinical-documents.js';
import { doctorProfiles } from '../../database/schema/doctor-profiles.js';
import { healthMetrics } from '../../database/schema/health-metrics.js';
import { users } from '../../database/schema/users.js';
import { clinicalNotes, examRequests, followUpRecommendations } from '../../database/schema/visit-records.js';
import { isoOrNull } from '../../lib/time.js';
import { metricColumns } from '../appointments/appointments.repository.js';
import { cancellationColumns, cancellationOf } from '../bookings/bookings.repository.js';
import { catalogName } from '../catalog/catalog.names.js';
import {
  EXAM_REOPENED_BY,
  FOLLOW_UP_REOPENED_BY,
  noteFreeTexts,
  notesFrom,
  requestNoteText,
  statusOf,
} from '../visit-records/visit-records.repository.js';
import { cursorOf, idKey, ordered, pageOf, withTexts, type ChartRow, type ChartScope, type TextPart } from './patient-chart.keyset.js';
import type { Encounter, EncounterFilter, EncounterOf } from './patient-chart.model.js';
import { latestResults } from './patient-chart.results.js';

type AppointmentEncounter = EncounterOf<'appointment'>;
type ExamEncounter = EncounterOf<'exam'>;
type EncounterRow = ChartRow<Encounter>;

const encounterDoctors = alias(users, 'encounter_doctors');

const doctorSpecialties = (doctorId: string) =>
  sql`select ${doctorProfiles.specialtyId} from ${doctorProfiles} where ${doctorProfiles.userId} = ${doctorId}`;

const filters: Record<EncounterFilter, (doctorId: string) => SQL | undefined> = {
  all: () => undefined,
  mine: (doctorId) => and(eq(bookings.kind, 'appointment'), eq(bookings.doctorId, doctorId)),
  specialties: (doctorId) =>
    and(eq(bookings.kind, 'appointment'), sql`${bookings.specialtyId} in (${doctorSpecialties(doctorId)})`),
};

const byBooking = <T extends { bookingId: string }>(rows: readonly T[]) => {
  const map = new Map<string, T[]>();
  for (const row of rows) map.set(row.bookingId, [...(map.get(row.bookingId) ?? []), row]);
  return map;
};

async function appointmentDetails({ tx, now, locale }: ChartScope, ids: string[]) {
  if (ids.length === 0) return [];
  return tx
    .select({
      id: bookings.id,
      at: bookings.startsAt,
      status: effectiveStatus(now),
      visitType: sql<VisitType>`${bookings.visitType}`,
      specialty: { id: specialties.id, name: catalogName('specialty', locale) },
      doctor: { id: encounterDoctors.id, fullName: encounterDoctors.fullName },
      cancellation: cancellationColumns,
      attendanceConfirmedAt: bookings.attendanceConfirmedAt,
    })
    .from(bookings)
    .innerJoin(specialties, eq(specialties.id, bookings.specialtyId))
    .innerJoin(encounterDoctors, eq(encounterDoctors.id, bookings.doctorId))
    .where(inArray(bookings.id, ids));
}

async function examDetails({ tx, now, locale }: ChartScope, ids: string[]) {
  if (ids.length === 0) return [];
  return tx
    .select({
      id: bookings.id,
      at: bookings.startsAt,
      status: effectiveStatus(now),
      examType: { id: examTypes.id, name: catalogName('exam_type', locale), kind: examTypes.kind },
      unit: { id: units.id, name: catalogName('unit', locale) },
    })
    .from(bookings)
    .innerJoin(examTypes, eq(examTypes.id, bookings.examTypeId))
    .innerJoin(units, eq(units.id, bookings.unitId))
    .where(inArray(bookings.id, ids));
}

async function careRecords({ tx, now, locale }: ChartScope, ids: string[]) {
  if (ids.length === 0) return { notes: [], requests: [], followUps: [] };
  const notes = await tx
    .select({
      bookingId: clinicalNotes.bookingId,
      chiefComplaint: clinicalNotes.chiefComplaint,
      findings: clinicalNotes.findings,
      plan: clinicalNotes.plan,
      patientInstructions: clinicalNotes.patientInstructions,
      sourceLocale: clinicalNotes.sourceLocale,
      updatedAt: clinicalNotes.updatedAt,
    })
    .from(clinicalNotes)
    .where(inArray(clinicalNotes.bookingId, ids));
  const requests = await tx
    .select({
      bookingId: examRequests.bookingId,
      id: examRequests.id,
      examType: { id: examTypes.id, name: catalogName('exam_type', locale), kind: examTypes.kind },
      note: examRequests.note,
      noteLocale: examRequests.noteSourceLocale,
      status: statusOf(examRequests.fulfilledBookingId, EXAM_REOPENED_BY, now),
      fulfilledExamId: examRequests.fulfilledBookingId,
    })
    .from(examRequests)
    .innerJoin(examTypes, eq(examTypes.id, examRequests.examTypeId))
    .where(inArray(examRequests.bookingId, ids))
    .orderBy(asc(examRequests.createdAt), asc(examRequests.id));
  const followUps = await tx
    .select({
      bookingId: followUpRecommendations.bookingId,
      specialty: { id: specialties.id, name: catalogName('specialty', locale) },
      dueOn: followUpRecommendations.dueOn,
      note: followUpRecommendations.note,
      noteLocale: followUpRecommendations.noteSourceLocale,
      status: statusOf(followUpRecommendations.fulfilledBookingId, FOLLOW_UP_REOPENED_BY, now),
      fulfilledAppointmentId: followUpRecommendations.fulfilledBookingId,
    })
    .from(followUpRecommendations)
    .innerJoin(specialties, eq(specialties.id, followUpRecommendations.specialtyId))
    .where(inArray(followUpRecommendations.bookingId, ids));
  return { notes, requests, followUps };
}

async function ownDocuments({ tx, doctorId }: ChartScope, ids: string[]) {
  if (ids.length === 0) return [];
  return tx
    .select({
      bookingId: clinicalDocuments.bookingId,
      id: clinicalDocuments.id,
      kind: clinicalDocuments.kind,
      issuedAt: clinicalDocuments.issuedAt,
      revokedAt: clinicalDocuments.revokedAt,
    })
    .from(clinicalDocuments)
    .where(and(inArray(clinicalDocuments.bookingId, ids), eq(clinicalDocuments.doctorId, doctorId)))
    .orderBy(desc(clinicalDocuments.issuedAt), desc(clinicalDocuments.id));
}

async function metricsOf({ tx }: ChartScope, ids: string[]) {
  if (ids.length === 0) return new Map<string, AppointmentEncounter['metrics']>();
  const rows = await tx
    .select({ bookingId: healthMetrics.bookingId, ...metricColumns })
    .from(healthMetrics)
    .where(inArray(healthMetrics.bookingId, ids));
  return new Map(
    rows.map(({ bookingId, recordedAt, ...values }) => [bookingId, { ...values, recordedAt: recordedAt.toISOString() }]),
  );
}

export async function readEncounters(scope: ChartScope, filter: EncounterFilter) {
  const { tx, patientId, doctorId, mayReadRecords, after, limit } = scope;
  const { sortColumns, after: afterWhere, orderBy } = ordered(bookings.startsAt, idKey(bookings.id), after);
  const page = await tx
    .select({ ...sortColumns, id: bookings.id, kind: bookings.kind })
    .from(bookings)
    .where(and(eq(bookings.patientId, patientId), filters[filter](doctorId), afterWhere))
    .orderBy(...orderBy)
    .limit(limit + 1);
  const ids = (kind: 'appointment' | 'exam') => page.filter((row) => row.kind === kind).map((row) => row.id);
  const appointments = await appointmentDetails(scope, ids('appointment'));
  const exams = await examDetails(scope, ids('exam'));
  const readable = appointments.filter((row) => mayReadRecords || row.doctor.id === doctorId).map((row) => row.id);
  const own = appointments.filter((row) => row.doctor.id === doctorId).map((row) => row.id);
  const records = await careRecords(scope, readable);
  const notes = byBooking(records.notes);
  const requests = byBooking(records.requests);
  const followUps = byBooking(records.followUps);
  const documents = byBooking(await ownDocuments(scope, own));
  const metrics = await metricsOf(scope, ids('appointment'));
  const results = await latestResults(tx, ids('exam'));

  const appointmentRows = new Map(
    appointments.map(({ at, cancellation, attendanceConfirmedAt, ...row }) => {
      const isOwn = row.doctor.id === doctorId;
      const [note] = notes.get(row.id) ?? [];
      const [followUp] = followUps.get(row.id) ?? [];
      const examRequestRows = requests.get(row.id) ?? [];
      const entry: AppointmentEncounter = {
        kind: 'appointment',
        ...row,
        at: at.toISOString(),
        own: isOwn,
        attendanceConfirmedAt: isoOrNull(attendanceConfirmedAt),
        cancellation: isOwn ? cancellationOf(cancellation) : null,
        restricted: !mayReadRecords && !isOwn,
        note: note
          ? {
              chiefComplaint: note.chiefComplaint,
              findings: note.findings,
              plan: note.plan,
              patientInstructions: note.patientInstructions,
              updatedAt: note.updatedAt.toISOString(),
            }
          : null,
        examRequests: examRequestRows.map(({ id, examType, note: text, status, fulfilledExamId }) => ({
          id,
          examType,
          note: text,
          status,
          fulfilledExamId: status === 'requested' ? null : fulfilledExamId,
        })),
        followUp: followUp
          ? {
              specialty: followUp.specialty,
              dueOn: followUp.dueOn,
              note: followUp.note,
              status: followUp.status,
              fulfilledAppointmentId: followUp.status === 'requested' ? null : followUp.fulfilledAppointmentId,
            }
          : null,
        documents: (documents.get(row.id) ?? []).map(({ id, kind, issuedAt, revokedAt }) => ({
          id,
          kind,
          issuedAt: issuedAt.toISOString(),
          revoked: revokedAt !== null,
        })),
        metrics: metrics.get(row.id) ?? null,
      };
      const parts: TextPart<AppointmentEncounter>[] = [];
      if (entry.cancellation?.reason)
        parts.push({
          sources: [
            {
              entity: 'booking',
              id: row.id,
              field: 'cancel_reason',
              text: entry.cancellation.reason,
              sourceLocale: cancellation.reasonLocale,
              protectedTerms: [row.doctor.fullName],
            },
          ],
          put: (current, [reason = null]) => ({
            ...current,
            cancellation: current.cancellation && { ...current.cancellation, reason },
          }),
        });
      if (note)
        parts.push({
          sources: noteFreeTexts(row.id, note, note.sourceLocale),
          put: (current, texts) => ({
            ...current,
            note: current.note && { ...current.note, ...notesFrom(texts) },
          }),
        });
      examRequestRows.forEach((request, index) =>
        parts.push({
          sources: [requestNoteText('exam_request', request.id, request.note, request.noteLocale)],
          put: (current, [text = null]) => ({
            ...current,
            examRequests: current.examRequests.map((item, at) => (at === index ? { ...item, note: text } : item)),
          }),
        }),
      );
      if (followUp)
        parts.push({
          sources: [requestNoteText('follow_up', row.id, followUp.note, followUp.noteLocale)],
          put: (current, [text = null]) => ({
            ...current,
            followUp: current.followUp && { ...current.followUp, note: text },
          }),
        });
      const texts = withTexts(entry, parts);
      return [row.id, { entry, ...(texts && { texts }) }] as const;
    }),
  );
  const examRows = new Map(
    exams.map(({ at, ...row }) => {
      const entry: ExamEncounter = { kind: 'exam', ...row, at: at.toISOString(), result: results.get(row.id) ?? null };
      return [row.id, { entry }] as const;
    }),
  );

  const found: EncounterRow[] = page.flatMap(({ atKey, key, id }) => {
    const row = appointmentRows.get(id) ?? examRows.get(id);
    return row ? [{ ...row, cursor: cursorOf({ atKey, key }) }] : [];
  });
  return pageOf(found, limit);
}
