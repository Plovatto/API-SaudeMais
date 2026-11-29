import { and, eq } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { bookings } from '../../database/schema/bookings.js';
import { examTypes, specialties } from '../../database/schema/catalog.js';
import { users } from '../../database/schema/users.js';
import {
  clinicalNotes,
  clinicalNoteVersions,
  examRequests,
  followUpRecommendations,
} from '../../database/schema/visit-records.js';
import { catalogName } from '../catalog/catalog.names.js';
import {
  currentNoteVersion,
  EXAM_REOPENED_BY,
  FOLLOW_UP_REOPENED_BY,
  noteFreeTexts,
  noteTextColumns,
  notesFrom,
  requestNoteText,
  statusOf,
} from '../visit-records/visit-records.repository.js';
import type { EntryOf } from './patient-chart.model.js';
import {
  cursorOf,
  idKey,
  ordered,
  type AnyProvider,
  type TimelineProvider,
  type TimelineScope,
} from './patient-chart.keyset.js';

const careDoctors = alias(users, 'care_doctors');

const authorColumns = {
  appointmentId: bookings.id,
  doctor: { id: careDoctors.id, fullName: careDoctors.fullName },
};

const authoredFor = ({ mayReadRecords, doctorId }: TimelineScope) =>
  mayReadRecords ? undefined : eq(bookings.doctorId, doctorId);

const clinicalNoteProvider: TimelineProvider<'clinical_note'> = {
  type: 'clinical_note',
  async read(scope) {
    const { tx, patientId, doctorId, locale, after, limit } = scope;
    const { sortColumns, after: afterWhere, orderBy } = ordered(
      'clinical_note',
      clinicalNotes.createdAt,
      idKey(clinicalNotes.bookingId),
      after,
    );
    const rows = await tx
      .select({
        ...sortColumns,
        ...authorColumns,
        at: clinicalNotes.createdAt,
        specialty: { id: specialties.id, name: catalogName('specialty', locale) },
        ...noteTextColumns,
        version: clinicalNotes.version,
        updatedAt: clinicalNoteVersions.createdAt,
      })
      .from(clinicalNotes)
      .innerJoin(clinicalNoteVersions, currentNoteVersion)
      .innerJoin(bookings, eq(bookings.id, clinicalNotes.bookingId))
      .innerJoin(careDoctors, eq(careDoctors.id, bookings.doctorId))
      .innerJoin(specialties, eq(specialties.id, bookings.specialtyId))
      .where(and(eq(bookings.patientId, patientId), authoredFor(scope), afterWhere))
      .orderBy(...orderBy)
      .limit(limit);
    return rows.map(({ atKey, key, at, updatedAt, sourceLocale, versionId, version, ...row }) => {
      const entry: EntryOf<'clinical_note'> = {
        type: 'clinical_note',
        id: row.appointmentId,
        ...row,
        edited: version > 1,
        own: row.doctor.id === doctorId,
        at: at.toISOString(),
        updatedAt: updatedAt.toISOString(),
      };
      return {
        entry,
        cursor: cursorOf('clinical_note', { atKey, key }),
        texts: {
          sources: noteFreeTexts(versionId, row, sourceLocale),
          apply: (texts: readonly (string | null)[]): EntryOf<'clinical_note'> => ({ ...entry, ...notesFrom(texts) }),
        },
      };
    });
  },
};

const examRequestProvider: TimelineProvider<'exam_request'> = {
  type: 'exam_request',
  async read(scope) {
    const { tx, patientId, doctorId, now, locale, after, limit } = scope;
    const { sortColumns, after: afterWhere, orderBy } = ordered(
      'exam_request',
      examRequests.createdAt,
      idKey(examRequests.id),
      after,
    );
    const rows = await tx
      .select({
        ...sortColumns,
        ...authorColumns,
        id: examRequests.id,
        at: examRequests.createdAt,
        examType: { id: examTypes.id, name: catalogName('exam_type', locale), kind: examTypes.kind },
        note: examRequests.note,
        noteLocale: examRequests.noteSourceLocale,
        status: statusOf(examRequests.fulfilledBookingId, EXAM_REOPENED_BY, now),
        fulfilledExamId: examRequests.fulfilledBookingId,
      })
      .from(examRequests)
      .innerJoin(bookings, eq(bookings.id, examRequests.bookingId))
      .innerJoin(careDoctors, eq(careDoctors.id, bookings.doctorId))
      .innerJoin(examTypes, eq(examTypes.id, examRequests.examTypeId))
      .where(and(eq(examRequests.patientId, patientId), authoredFor(scope), afterWhere))
      .orderBy(...orderBy)
      .limit(limit);
    return rows.map(({ atKey, key, at, noteLocale, fulfilledExamId, ...row }) => {
      const entry: EntryOf<'exam_request'> = {
        type: 'exam_request',
        ...row,
        own: row.doctor.id === doctorId,
        at: at.toISOString(),
        fulfilledExamId: row.status === 'requested' ? null : fulfilledExamId,
      };
      return {
        entry,
        cursor: cursorOf('exam_request', { atKey, key }),
        texts: {
          sources: [requestNoteText('exam_request', row.id, row.note, noteLocale)],
          apply: ([note = null]: readonly (string | null)[]): EntryOf<'exam_request'> => ({ ...entry, note }),
        },
      };
    });
  },
};

const followUpProvider: TimelineProvider<'follow_up'> = {
  type: 'follow_up',
  async read(scope) {
    const { tx, patientId, doctorId, now, locale, after, limit } = scope;
    const { sortColumns, after: afterWhere, orderBy } = ordered(
      'follow_up',
      followUpRecommendations.createdAt,
      idKey(followUpRecommendations.bookingId),
      after,
    );
    const rows = await tx
      .select({
        ...sortColumns,
        ...authorColumns,
        at: followUpRecommendations.createdAt,
        specialty: { id: specialties.id, name: catalogName('specialty', locale) },
        dueOn: followUpRecommendations.dueOn,
        note: followUpRecommendations.note,
        noteLocale: followUpRecommendations.noteSourceLocale,
        status: statusOf(followUpRecommendations.fulfilledBookingId, FOLLOW_UP_REOPENED_BY, now),
        fulfilledAppointmentId: followUpRecommendations.fulfilledBookingId,
      })
      .from(followUpRecommendations)
      .innerJoin(bookings, eq(bookings.id, followUpRecommendations.bookingId))
      .innerJoin(careDoctors, eq(careDoctors.id, bookings.doctorId))
      .innerJoin(specialties, eq(specialties.id, followUpRecommendations.specialtyId))
      .where(and(eq(followUpRecommendations.patientId, patientId), authoredFor(scope), afterWhere))
      .orderBy(...orderBy)
      .limit(limit);
    return rows.map(({ atKey, key, at, noteLocale, fulfilledAppointmentId, ...row }) => {
      const entry: EntryOf<'follow_up'> = {
        type: 'follow_up',
        id: row.appointmentId,
        ...row,
        own: row.doctor.id === doctorId,
        at: at.toISOString(),
        fulfilledAppointmentId: row.status === 'requested' ? null : fulfilledAppointmentId,
      };
      return {
        entry,
        cursor: cursorOf('follow_up', { atKey, key }),
        texts: {
          sources: [requestNoteText('follow_up', row.appointmentId, row.note, noteLocale)],
          apply: ([note = null]: readonly (string | null)[]): EntryOf<'follow_up'> => ({ ...entry, note }),
        },
      };
    });
  },
};

export const careRecordProviders: readonly AnyProvider[] = [clinicalNoteProvider, examRequestProvider, followUpProvider];
