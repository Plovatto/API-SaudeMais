import { and, asc, desc, eq, inArray, isNotNull, max, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { alias } from 'drizzle-orm/pg-core';
import { readSnapshot, type Database, type Transaction } from '../../database/pg-client.js';
import { bookingEvents, bookings, type BookingStatus } from '../../database/schema/bookings.js';
import { examTypes, specialties } from '../../database/schema/catalog.js';
import { contentTranslations } from '../../database/schema/content-translations.js';
import { users } from '../../database/schema/users.js';
import { clinicalNotes, examRequests, followUpRecommendations } from '../../database/schema/visit-records.js';
import type { Locale } from '../../lib/locale.js';
import type { FreeText } from '../content-translations/content-translations.free-text.js';
import { pageOf, type Pagination } from '../../lib/pagination.js';
import { DAY, HOUR } from '../../lib/time.js';
import { attendedWithin } from '../bookings/bookings.repository.js';
import { catalogName } from '../catalog/catalog.names.js';
import { EDIT_WINDOW_HOURS, type ClinicalNoteInput, type RequestStatus, type VisitRecordInput } from './visit-records.model.js';

export const CARE_WINDOW = 30 * DAY;

export const EXAM_REOPENED_BY: readonly BookingStatus[] = ['cancelled'];
export const FOLLOW_UP_REOPENED_BY: readonly BookingStatus[] = ['cancelled', 'expired', 'no_show'];

export interface NoteTexts {
  chiefComplaint: string | null;
  findings: string | null;
  plan: string | null;
  patientInstructions: string | null;
}

export const NOTE_FIELDS = {
  chiefComplaint: 'chief_complaint',
  findings: 'findings',
  plan: 'plan',
  patientInstructions: 'patient_instructions',
} as const satisfies Record<keyof NoteTexts, string>;

const noteKeys = Object.keys(NOTE_FIELDS) as (keyof NoteTexts)[];

export const noteFreeTexts = (bookingId: string, note: NoteTexts, sourceLocale: Locale): FreeText[] =>
  noteKeys.map((key) => ({
    entity: 'clinical_note',
    id: bookingId,
    field: NOTE_FIELDS[key],
    text: note[key],
    sourceLocale,
  }));

export const requestNoteText = (
  entity: 'exam_request' | 'follow_up',
  id: string,
  text: string | null,
  sourceLocale: FreeText['sourceLocale'],
): FreeText => ({ entity, id, field: 'note', text, sourceLocale });

export const notesFrom = (texts: readonly (string | null)[]): NoteTexts => ({
  chiefComplaint: texts[0] ?? null,
  findings: texts[1] ?? null,
  plan: texts[2] ?? null,
  patientInstructions: texts[3] ?? null,
});

export interface TextLocale {
  text: string;
  locale: Locale;
}

export interface RecordLocales {
  note: Locale;
  examRequests: (Locale | null)[];
  followUp: Locale | null;
}

interface NewRecord {
  bookingId: string;
  patientId: string;
  specialtyId: string;
  dueOn: string | null;
  record: VisitRecordInput;
  locales: RecordLocales;
  now: Date;
}

interface Fulfilment {
  id: string;
  patientId: string;
  bookingId: string;
  now: Date;
}

const doctorUsers = alias(users, 'doctor_users');

const statusList = (statuses: readonly BookingStatus[]) =>
  sql.join(
    statuses.map((status) => sql`${status}`),
    sql`, `,
  );

const isOpen = (fulfilled: AnyPgColumn, reopenedBy: readonly BookingStatus[], now: Date): SQL =>
  sql`(${fulfilled} is null or exists (select 1 from ${bookings} as linked where linked.id = ${fulfilled} and (linked.status in (${statusList(reopenedBy)}) or (linked.status = 'pending' and linked.starts_at <= ${now}))))`;

export const statusOf = (fulfilled: AnyPgColumn, reopenedBy: readonly BookingStatus[], now: Date) =>
  sql<RequestStatus>`case when ${isOpen(fulfilled, reopenedBy, now)} then 'requested' when exists (select 1 from ${bookings} as linked where linked.id = ${fulfilled} and linked.status = 'completed') then 'done' else 'scheduled' end`;

const blankToNull = (value: string | undefined): string | null => value || null;

const noteValues = (note: ClinicalNoteInput): NoteTexts => ({
  chiefComplaint: blankToNull(note.chiefComplaint),
  findings: blankToNull(note.findings),
  plan: blankToNull(note.plan),
  patientInstructions: blankToNull(note.patientInstructions),
});

const noteColumns = {
  chiefComplaint: clinicalNotes.chiefComplaint,
  findings: clinicalNotes.findings,
  plan: clinicalNotes.plan,
  patientInstructions: clinicalNotes.patientInstructions,
  sourceLocale: clinicalNotes.sourceLocale,
  createdAt: clinicalNotes.createdAt,
  updatedAt: clinicalNotes.updatedAt,
};

const appointmentWith = (id: string) => and(eq(bookings.id, id), eq(bookings.kind, 'appointment'));

export async function doctorMayRead(
  db: Pick<Database, '$count'>,
  doctorId: string,
  patientId: string,
  now: Date,
): Promise<boolean> {
  return (await db.$count(bookings, attendedWithin(doctorId, patientId, now, CARE_WINDOW))) > 0;
}

async function completedAt(db: Pick<Database, 'select'>, bookingId: string): Promise<Date | null> {
  const [row] = await db
    .select({ at: max(bookingEvents.createdAt) })
    .from(bookingEvents)
    .where(and(eq(bookingEvents.bookingId, bookingId), eq(bookingEvents.eventType, 'completed')));
  return row?.at ?? null;
}

export const editableUntil = (completed: Date | null): Date | null =>
  completed && new Date(completed.getTime() + EDIT_WINDOW_HOURS * HOUR);

export async function activeExamTypes(tx: Transaction, ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  const rows = await tx
    .select({ id: examTypes.id })
    .from(examTypes)
    .where(and(inArray(examTypes.id, ids), eq(examTypes.isActive, true)))
    .for('share');
  return rows.length;
}

export async function insertRecord(tx: Transaction, input: NewRecord) {
  const { bookingId, patientId, specialtyId, dueOn, record, locales, now } = input;
  const stamps = { createdAt: now, updatedAt: now };
  if (record.note) {
    await tx.insert(clinicalNotes).values({ bookingId, ...noteValues(record.note), sourceLocale: locales.note, ...stamps });
  }
  const requests = record.examRequests ?? [];
  if (requests.length > 0) {
    await tx.insert(examRequests).values(
      requests.map(({ examTypeId, note }, index) => ({
        bookingId,
        patientId,
        examTypeId,
        note: blankToNull(note),
        noteSourceLocale: note ? (locales.examRequests[index] ?? null) : null,
        ...stamps,
      })),
    );
  }
  if (record.followUp && dueOn) {
    const { note } = record.followUp;
    await tx.insert(followUpRecommendations).values({
      bookingId,
      patientId,
      specialtyId,
      dueOn,
      note: blankToNull(note),
      noteSourceLocale: note ? locales.followUp : null,
      ...stamps,
    });
  }
}

export async function fulfilExamRequest(tx: Transaction, examTypeId: string, fulfilment: Fulfilment): Promise<boolean> {
  const rows = await tx
    .update(examRequests)
    .set({ fulfilledBookingId: fulfilment.bookingId, updatedAt: fulfilment.now })
    .where(
      and(
        eq(examRequests.id, fulfilment.id),
        eq(examRequests.patientId, fulfilment.patientId),
        eq(examRequests.examTypeId, examTypeId),
        isOpen(examRequests.fulfilledBookingId, EXAM_REOPENED_BY, fulfilment.now),
      ),
    )
    .returning({ id: examRequests.id });
  return rows.length > 0;
}

export async function fulfilFollowUp(tx: Transaction, specialtyId: string, fulfilment: Fulfilment): Promise<boolean> {
  const rows = await tx
    .update(followUpRecommendations)
    .set({ fulfilledBookingId: fulfilment.bookingId, updatedAt: fulfilment.now })
    .where(
      and(
        eq(followUpRecommendations.bookingId, fulfilment.id),
        eq(followUpRecommendations.patientId, fulfilment.patientId),
        eq(followUpRecommendations.specialtyId, specialtyId),
        isOpen(followUpRecommendations.fulfilledBookingId, FOLLOW_UP_REOPENED_BY, fulfilment.now),
      ),
    )
    .returning({ id: followUpRecommendations.bookingId });
  return rows.length > 0;
}

export async function patientInstructionsOf(db: Pick<Database, 'select'>, bookingId: string) {
  const [row] = await db
    .select({ text: clinicalNotes.patientInstructions, locale: clinicalNotes.sourceLocale })
    .from(clinicalNotes)
    .where(and(eq(clinicalNotes.bookingId, bookingId), isNotNull(clinicalNotes.patientInstructions)));
  return row?.text ? { text: row.text, locale: row.locale } : null;
}

export async function clinicalNotesOfPatient(
  db: Database,
  { doctorId, patientId, now, locale }: { doctorId: string; patientId: string; now: Date; locale: Locale },
  pagination: Pagination,
) {
  return db.transaction(async (tx) => {
    if (!(await doctorMayRead(tx, doctorId, patientId, now))) return undefined;
    const where = and(eq(bookings.patientId, patientId), eq(bookings.kind, 'appointment'));
    const query = tx
      .select({
        bookingId: clinicalNotes.bookingId,
        startsAt: bookings.startsAt,
        doctor: { id: doctorUsers.id, fullName: doctorUsers.fullName },
        specialty: { id: specialties.id, name: catalogName('specialty', locale) },
        ...noteColumns,
      })
      .from(clinicalNotes)
      .innerJoin(bookings, eq(bookings.id, clinicalNotes.bookingId))
      .innerJoin(doctorUsers, sql`${doctorUsers.id} = ${bookings.doctorId}`)
      .innerJoin(specialties, sql`${specialties.id} = ${bookings.specialtyId}`)
      .where(where)
      .orderBy(desc(bookings.startsAt), asc(bookings.id))
      .$dynamic();
    const total = () =>
      tx.$count(clinicalNotes, sql`exists (select 1 from ${bookings} where ${bookings.id} = ${clinicalNotes.bookingId} and ${where})`);
    return pageOf(query, pagination, total);
  }, readSnapshot);
}

export type PatientNotesPage = NonNullable<Awaited<ReturnType<typeof clinicalNotesOfPatient>>>;

export class VisitRecordsRepository {
  constructor(private readonly db: Database) {}

  async bookingFacts(tx: Transaction, bookingId: string) {
    const [row] = await tx
      .select({ patientId: bookings.patientId, specialtyId: sql<string>`${bookings.specialtyId}`, startsAt: bookings.startsAt })
      .from(bookings)
      .where(appointmentWith(bookingId));
    return row;
  }

  find(bookingId: string, doctorId: string, now: Date, locale: Locale) {
    return this.db.transaction(async (tx) => {
      const [booking] = await tx
        .select({ doctorId: bookings.doctorId, patientId: bookings.patientId, status: bookings.status })
        .from(bookings)
        .where(appointmentWith(bookingId));
      if (!booking) return undefined;
      const isAuthor = booking.doctorId === doctorId;
      if (!isAuthor && !(await doctorMayRead(tx, doctorId, booking.patientId, now))) return undefined;
      const completed = booking.status === 'completed' ? await completedAt(tx, bookingId) : null;
      const [note] = await tx.select(noteColumns).from(clinicalNotes).where(eq(clinicalNotes.bookingId, bookingId));
      const requests = await tx
        .select({
          id: examRequests.id,
          examType: { id: examTypes.id, name: catalogName('exam_type', locale) },
          note: examRequests.note,
          noteLocale: examRequests.noteSourceLocale,
          status: statusOf(examRequests.fulfilledBookingId, EXAM_REOPENED_BY, now),
        })
        .from(examRequests)
        .innerJoin(examTypes, eq(examTypes.id, examRequests.examTypeId))
        .where(eq(examRequests.bookingId, bookingId))
        .orderBy(asc(examRequests.createdAt), asc(examRequests.id));
      const [followUp] = await tx
        .select({
          dueOn: followUpRecommendations.dueOn,
          specialty: { id: specialties.id, name: catalogName('specialty', locale) },
          note: followUpRecommendations.note,
          noteLocale: followUpRecommendations.noteSourceLocale,
          status: statusOf(followUpRecommendations.fulfilledBookingId, FOLLOW_UP_REOPENED_BY, now),
        })
        .from(followUpRecommendations)
        .innerJoin(specialties, eq(specialties.id, followUpRecommendations.specialtyId))
        .where(eq(followUpRecommendations.bookingId, bookingId));
      return { isAuthor, completed, note, requests, followUp };
    }, readSnapshot);
  }

  async lockForNote(tx: Transaction, bookingId: string, doctorId: string) {
    const [booking] = await tx
      .select({ status: bookings.status })
      .from(bookings)
      .where(and(appointmentWith(bookingId), eq(bookings.doctorId, doctorId)))
      .for('no key update');
    if (!booking) return undefined;
    const completed = booking.status === 'completed' ? await completedAt(tx, bookingId) : null;
    const [note] = await tx
      .select({ ...noteColumns })
      .from(clinicalNotes)
      .where(eq(clinicalNotes.bookingId, bookingId))
      .for('update');
    return { completed, note };
  }

  async saveNote(tx: Transaction, bookingId: string, texts: NoteTexts, sourceLocale: Locale, now: Date) {
    await tx
      .insert(clinicalNotes)
      .values({ bookingId, ...texts, sourceLocale, createdAt: now, updatedAt: now })
      .onConflictDoUpdate({ target: clinicalNotes.bookingId, set: { ...texts, sourceLocale, updatedAt: now } });
    await tx
      .delete(contentTranslations)
      .where(and(eq(contentTranslations.entityType, 'clinical_note'), eq(contentTranslations.entityId, bookingId)));
  }

  carePlan(patientId: string, now: Date, locale: Locale) {
    return this.db.transaction(async (tx) => {
      const exams = await tx
        .select({
          id: examRequests.id,
          examType: { id: examTypes.id, name: catalogName('exam_type', locale), kind: examTypes.kind },
          doctor: { id: doctorUsers.id, fullName: doctorUsers.fullName },
          requestedAt: bookings.startsAt,
          note: examRequests.note,
          noteLocale: examRequests.noteSourceLocale,
        })
        .from(examRequests)
        .innerJoin(bookings, eq(bookings.id, examRequests.bookingId))
        .innerJoin(doctorUsers, sql`${doctorUsers.id} = ${bookings.doctorId}`)
        .innerJoin(examTypes, eq(examTypes.id, examRequests.examTypeId))
        .where(
          and(
            eq(examRequests.patientId, patientId),
            eq(examTypes.isActive, true),
            isOpen(examRequests.fulfilledBookingId, EXAM_REOPENED_BY, now),
          ),
        )
        .orderBy(desc(examRequests.createdAt), desc(examRequests.id))
        .limit(50);
      const followUps = await tx
        .select({
          id: followUpRecommendations.bookingId,
          doctor: { id: doctorUsers.id, fullName: doctorUsers.fullName },
          specialty: { id: specialties.id, name: catalogName('specialty', locale) },
          dueOn: followUpRecommendations.dueOn,
          note: followUpRecommendations.note,
          noteLocale: followUpRecommendations.noteSourceLocale,
        })
        .from(followUpRecommendations)
        .innerJoin(bookings, eq(bookings.id, followUpRecommendations.bookingId))
        .innerJoin(doctorUsers, sql`${doctorUsers.id} = ${bookings.doctorId}`)
        .innerJoin(specialties, eq(specialties.id, followUpRecommendations.specialtyId))
        .where(
          and(
            eq(followUpRecommendations.patientId, patientId),
            eq(specialties.isActive, true),
            isOpen(followUpRecommendations.fulfilledBookingId, FOLLOW_UP_REOPENED_BY, now),
          ),
        )
        .orderBy(asc(followUpRecommendations.dueOn), asc(followUpRecommendations.bookingId))
        .limit(50);
      return { exams, followUps };
    }, readSnapshot);
  }
}

