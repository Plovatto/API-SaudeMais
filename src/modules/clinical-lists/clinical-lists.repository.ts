import { and, asc, desc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Database, Transaction } from '../../database/pg-client.js';
import { bookings } from '../../database/schema/bookings.js';
import { examTypes, specialties } from '../../database/schema/catalog.js';
import {
  allergies,
  allergyStatements,
  medications,
  problems,
  type EntrySource,
  type MedicationStatus,
  type ProblemStatus,
} from '../../database/schema/clinical-lists.js';
import { examResults } from '../../database/schema/exam-results.js';
import { icdCodes, type DiagnosisVerification } from '../../database/schema/icd-codes.js';
import { users } from '../../database/schema/users.js';
import { clinicalNotes, clinicalNoteVersions, examRequests, followUpRecommendations } from '../../database/schema/visit-records.js';
import type { Locale } from '../../lib/locale.js';
import type { Pagination } from '../../lib/pagination.js';
import { catalogName } from '../catalog/catalog.names.js';
import { currentIcd, icdCodeColumns } from '../icd-codes/icd-codes.repository.js';
import {
  currentNoteVersion,
  EXAM_REOPENED_BY,
  FOLLOW_UP_REOPENED_BY,
  noteTextColumns,
  statusOf,
} from '../visit-records/visit-records.repository.js';
import type { AllergyState } from './clinical-lists.model.js';

const CLINICAL_LIST_LOCK = 727_039;
const PENDING_LIMIT = 50;

const recorders = alias(users, 'recorders');
const confirmers = alias(users, 'confirmers');
const requesters = alias(users, 'requesters');

export type ReportedTable = typeof allergies | typeof medications;
type Reader = Pick<Database, 'select' | '$count'>;

const personOf = (table: typeof recorders) => ({ id: table.id, fullName: table.fullName });

const reportedColumns = (table: ReportedTable) => ({
  source: table.source,
  sourceLocale: table.sourceLocale,
  recordedBy: personOf(recorders),
  confirmedById: table.confirmedBy,
  confirmerName: confirmers.fullName,
  confirmedAt: table.confirmedAt,
  createdAt: table.createdAt,
  updatedAt: table.updatedAt,
});

const allergyColumns = {
  id: allergies.id,
  substance: sql<string>`${allergies.substance}::text`,
  category: allergies.category,
  severity: allergies.severity,
  reaction: allergies.reaction,
  ...reportedColumns(allergies),
};

const medicationColumns = {
  id: medications.id,
  name: medications.name,
  dose: medications.dose,
  instructions: medications.instructions,
  startedOn: medications.startedOn,
  status: medications.status,
  stoppedOn: medications.stoppedOn,
  endsOn: medications.endsOn,
  ...reportedColumns(medications),
};

const problemColumns = {
  id: problems.id,
  icd: icdCodeColumns,
  clinicalStatus: problems.clinicalStatus,
  resolvedOn: problems.resolvedOn,
  verification: problems.verification,
  onsetOn: problems.onsetOn,
  recordedBy: personOf(recorders),
  originAppointmentId: problems.originBookingId,
  createdAt: problems.createdAt,
  updatedAt: problems.updatedAt,
};

const severityRank = sql`case ${allergies.severity} when 'severe' then 0 when 'moderate' then 1 else 2 end`;

export const activeOf = (table: ReportedTable | typeof problems, patientId: string) =>
  and(eq(table.patientId, patientId), isNull(table.removedAt));

interface Window {
  limit: number;
  offset?: number;
}

const windowOf = ({ page, pageSize }: Pagination): Window => ({ limit: pageSize, offset: (page - 1) * pageSize });

export function selectAllergies(db: Reader, where: SQL | undefined, { limit, offset = 0 }: Window) {
  return db
    .select(allergyColumns)
    .from(allergies)
    .innerJoin(recorders, eq(recorders.id, allergies.recordedBy))
    .leftJoin(confirmers, eq(confirmers.id, allergies.confirmedBy))
    .where(where)
    .orderBy(severityRank, desc(allergies.createdAt), desc(allergies.id))
    .limit(limit)
    .offset(offset);
}

export function selectMedications(db: Reader, where: SQL | undefined, { limit, offset = 0 }: Window) {
  return db
    .select(medicationColumns)
    .from(medications)
    .innerJoin(recorders, eq(recorders.id, medications.recordedBy))
    .leftJoin(confirmers, eq(confirmers.id, medications.confirmedBy))
    .where(where)
    .orderBy(desc(sql`${medications.status} = 'in_use'`), desc(medications.createdAt), desc(medications.id))
    .limit(limit)
    .offset(offset);
}

export function selectProblems(db: Reader, where: SQL | undefined, { limit, offset = 0 }: Window) {
  return db
    .select(problemColumns)
    .from(problems)
    .innerJoin(icdCodes, eq(icdCodes.id, problems.icdCodeId))
    .innerJoin(recorders, eq(recorders.id, problems.recordedBy))
    .where(where)
    .orderBy(desc(sql`${problems.clinicalStatus} = 'active'`), desc(problems.createdAt), desc(problems.id))
    .limit(limit)
    .offset(offset);
}

export type AllergyRow = Awaited<ReturnType<typeof selectAllergies>>[number];
export type MedicationRow = Awaited<ReturnType<typeof selectMedications>>[number];
export type ProblemRow = Awaited<ReturnType<typeof selectProblems>>[number];

export async function allergyStateOf(db: Reader, patientId: string): Promise<AllergyState> {
  if ((await db.$count(allergies, activeOf(allergies, patientId))) > 0) return 'has_allergies';
  return (await db.$count(allergyStatements, eq(allergyStatements.patientId, patientId))) > 0
    ? 'no_known_allergies'
    : 'unknown';
}

export const problemStatusWhere = (patientId: string, status: ProblemStatus | undefined) =>
  and(activeOf(problems, patientId), status ? eq(problems.clinicalStatus, status) : undefined);

export const medicationStatusWhere = (patientId: string, status: MedicationStatus | undefined) =>
  and(activeOf(medications, patientId), status ? eq(medications.status, status) : undefined);

export async function pageFrom<T>(
  db: Reader,
  table: ReportedTable | typeof problems,
  where: SQL | undefined,
  pagination: Pagination,
  select: (db: Reader, where: SQL | undefined, window: Window) => Promise<T[]>,
) {
  const items = await select(db, where, windowOf(pagination));
  return { items, page: pagination.page, pageSize: pagination.pageSize, total: await db.$count(table, where) };
}

export async function lockPatientLists(tx: Transaction, patientId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(${CLINICAL_LIST_LOCK}, hashtext(${patientId}))`);
}

export interface EntryScope {
  id: string;
  patientId: string;
  ownReportOf?: string;
}

const entryWhere = (table: ReportedTable, { id, patientId, ownReportOf }: EntryScope) =>
  and(
    eq(table.id, id),
    eq(table.patientId, patientId),
    isNull(table.removedAt),
    ownReportOf ? and(eq(table.recordedBy, ownReportOf), isNull(table.confirmedBy)) : undefined,
  );

export async function entryExists(tx: Transaction, table: ReportedTable | typeof problems, scope: EntryScope) {
  const own = scope.ownReportOf ? eq(table.recordedBy, scope.ownReportOf) : undefined;
  return (await tx.$count(table, and(eq(table.id, scope.id), activeOf(table, scope.patientId), own))) > 0;
}

export async function updateReported(
  tx: Transaction,
  table: ReportedTable,
  scope: EntryScope,
  changes: Record<string, unknown>,
): Promise<boolean> {
  const rows = await tx
    .update(table)
    .set(changes)
    .where(entryWhere(table, scope))
    .returning({ id: table.id });
  return rows.length > 0;
}

export async function confirmReported(tx: Transaction, table: ReportedTable, scope: EntryScope, doctorId: string, now: Date) {
  const rows = await tx
    .update(table)
    .set({ confirmedBy: doctorId, confirmedAt: now, updatedAt: now })
    .where(and(entryWhere(table, scope), isNull(table.confirmedBy)))
    .returning({ id: table.id });
  return rows.length > 0;
}

export async function removeEntry(
  tx: Transaction,
  table: ReportedTable | typeof problems,
  scope: EntryScope,
  actorId: string,
  now: Date,
) {
  const where =
    table === problems
      ? and(eq(problems.id, scope.id), activeOf(problems, scope.patientId))
      : entryWhere(table as ReportedTable, scope);
  const rows = await tx
    .update(table)
    .set({ removedBy: actorId, removedAt: now, updatedAt: now })
    .where(where)
    .returning({ id: table.id });
  return rows.length > 0;
}

export async function currentProblem(tx: Transaction, scope: EntryScope) {
  const [row] = await tx
    .select({ onsetOn: problems.onsetOn, resolvedOn: problems.resolvedOn, clinicalStatus: problems.clinicalStatus })
    .from(problems)
    .where(and(eq(problems.id, scope.id), activeOf(problems, scope.patientId)))
    .for('update');
  return row;
}

export async function currentMedication(tx: Transaction, scope: EntryScope) {
  const [row] = await tx
    .select({
      startedOn: medications.startedOn,
      stoppedOn: medications.stoppedOn,
      status: medications.status,
      instructions: medications.instructions,
      confirmedBy: medications.confirmedBy,
      recordedBy: medications.recordedBy,
    })
    .from(medications)
    .where(and(eq(medications.id, scope.id), activeOf(medications, scope.patientId)))
    .for('update');
  return row;
}

export async function medicationInUseNamed(tx: Transaction, patientId: string, name: string) {
  const [row] = await tx
    .select({
      id: medications.id,
      startedOn: medications.startedOn,
      confirmedBy: medications.confirmedBy,
      originDocumentId: medications.originDocumentId,
    })
    .from(medications)
    .where(
      and(
        activeOf(medications, patientId),
        eq(medications.status, 'in_use'),
        sql`lower(${medications.name}) = lower(${name})`,
      ),
    )
    .orderBy(desc(medications.createdAt), desc(medications.id))
    .limit(1)
    .for('update');
  return row;
}

export function stopPrescribed(tx: Transaction, documentId: string, stoppedOn: string, now: Date) {
  return tx
    .update(medications)
    .set({ status: 'stopped', stoppedOn, updatedAt: now })
    .where(
      and(
        eq(medications.originDocumentId, documentId),
        eq(medications.status, 'in_use'),
        isNull(medications.removedAt),
      ),
    )
    .returning({ id: medications.id, patientId: medications.patientId });
}

export async function currentAllergy(tx: Transaction, scope: EntryScope) {
  const [row] = await tx
    .select({
      substance: sql<string>`${allergies.substance}::text`,
      reaction: allergies.reaction,
      confirmedBy: allergies.confirmedBy,
      recordedBy: allergies.recordedBy,
    })
    .from(allergies)
    .where(and(eq(allergies.id, scope.id), activeOf(allergies, scope.patientId)))
    .for('update');
  return row;
}

type NewAllergy = typeof allergies.$inferInsert;
type NewMedication = Omit<typeof medications.$inferInsert, 'status'>;
type MedicationChanges = Partial<typeof medications.$inferInsert>;

export function insertAllergy(tx: Transaction, allergy: NewAllergy) {
  return tx.insert(allergies).values(allergy).returning({ id: allergies.id });
}

export function insertMedication(tx: Transaction, medication: NewMedication) {
  return tx
    .insert(medications)
    .values({ ...medication, status: 'in_use' })
    .returning({ id: medications.id });
}

export function updateProblem(tx: Transaction, id: string, patientId: string, changes: Partial<typeof problems.$inferInsert>) {
  return tx
    .update(problems)
    .set(changes)
    .where(and(eq(problems.id, id), activeOf(problems, patientId)));
}

export function updateMedicationFields(tx: Transaction, id: string, changes: MedicationChanges) {
  return tx.update(medications).set(changes).where(eq(medications.id, id));
}

export async function icdAvailable(tx: Transaction, ...icdCodeIds: string[]): Promise<boolean> {
  return (await tx.$count(icdCodes, and(inArray(icdCodes.id, icdCodeIds), currentIcd))) === new Set(icdCodeIds).size;
}

export interface NewProblem {
  patientId: string;
  icdCodeId: string;
  verification: DiagnosisVerification;
  onsetOn: string | null;
  originBookingId: string | null;
  recordedBy: string;
  now: Date;
}

export function insertProblem(tx: Transaction, { now, ...problem }: NewProblem, { skipDuplicate = false } = {}) {
  const insert = tx
    .insert(problems)
    .values({ ...problem, clinicalStatus: 'active', createdAt: now, updatedAt: now });
  return (skipDuplicate ? insert.onConflictDoNothing() : insert).returning({ id: problems.id });
}

export async function ownAppointment(tx: Transaction, id: string, patientId: string, doctorId: string): Promise<boolean> {
  return (
    (await tx.$count(
      bookings,
      and(
        eq(bookings.id, id),
        eq(bookings.kind, 'appointment'),
        eq(bookings.patientId, patientId),
        eq(bookings.doctorId, doctorId),
      ),
    )) > 0
  );
}

export async function setNoKnownAllergies(
  tx: Transaction,
  patientId: string,
  recorder: { id: string; source: EntrySource },
  now: Date,
) {
  await tx
    .insert(allergyStatements)
    .values({
      patientId,
      status: 'no_known_allergies',
      source: recorder.source,
      recordedBy: recorder.id,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: allergyStatements.patientId,
      set: { source: recorder.source, recordedBy: recorder.id, updatedAt: now },
    });
}

export async function clearAllergyStatement(tx: Transaction, patientId: string): Promise<boolean> {
  const rows = await tx
    .delete(allergyStatements)
    .where(eq(allergyStatements.patientId, patientId))
    .returning({ patientId: allergyStatements.patientId });
  return rows.length > 0;
}

interface PendingScope {
  patientId: string;
  doctorId: string;
  mayRead: boolean;
  now: Date;
  locale: Locale;
}

const authoredBy = ({ mayRead, doctorId }: PendingScope) => (mayRead ? undefined : eq(bookings.doctorId, doctorId));

export async function pendingExamRequests(tx: Transaction, scope: PendingScope) {
  return tx
    .select({
      id: examRequests.id,
      appointmentId: examRequests.bookingId,
      examType: { id: examTypes.id, name: catalogName('exam_type', scope.locale), kind: examTypes.kind },
      doctor: { id: requesters.id, fullName: requesters.fullName },
      requestedAt: bookings.startsAt,
      status: statusOf(examRequests.fulfilledBookingId, EXAM_REOPENED_BY, scope.now),
      note: examRequests.note,
      noteLocale: examRequests.noteSourceLocale,
    })
    .from(examRequests)
    .innerJoin(bookings, eq(bookings.id, examRequests.bookingId))
    .innerJoin(requesters, eq(requesters.id, bookings.doctorId))
    .innerJoin(examTypes, eq(examTypes.id, examRequests.examTypeId))
    .where(
      and(
        eq(examRequests.patientId, scope.patientId),
        authoredBy(scope),
        sql`not exists (select 1 from ${examResults} where ${examResults.bookingId} = ${examRequests.fulfilledBookingId})`,
      ),
    )
    .orderBy(desc(examRequests.createdAt), desc(examRequests.id))
    .limit(PENDING_LIMIT);
}

export async function pendingFollowUps(tx: Transaction, scope: PendingScope) {
  return tx
    .select({
      id: followUpRecommendations.bookingId,
      doctor: { id: requesters.id, fullName: requesters.fullName },
      specialty: { id: specialties.id, name: catalogName('specialty', scope.locale) },
      dueOn: followUpRecommendations.dueOn,
      note: followUpRecommendations.note,
      noteLocale: followUpRecommendations.noteSourceLocale,
    })
    .from(followUpRecommendations)
    .innerJoin(bookings, eq(bookings.id, followUpRecommendations.bookingId))
    .innerJoin(requesters, eq(requesters.id, bookings.doctorId))
    .innerJoin(specialties, eq(specialties.id, followUpRecommendations.specialtyId))
    .where(
      and(
        eq(followUpRecommendations.patientId, scope.patientId),
        authoredBy(scope),
        sql`${statusOf(followUpRecommendations.fulfilledBookingId, FOLLOW_UP_REOPENED_BY, scope.now)} = 'requested'`,
      ),
    )
    .orderBy(asc(followUpRecommendations.dueOn), asc(followUpRecommendations.bookingId))
    .limit(PENDING_LIMIT);
}

export async function lastCompletedVisit(tx: Transaction, patientId: string, locale: Locale) {
  const [row] = await tx
    .select({
      appointmentId: bookings.id,
      startsAt: bookings.startsAt,
      doctor: { id: requesters.id, fullName: requesters.fullName },
      specialty: { id: specialties.id, name: catalogName('specialty', locale) },
      hasNote: sql<boolean>`${clinicalNotes.bookingId} is not null`,
      ...noteTextColumns,
    })
    .from(bookings)
    .innerJoin(requesters, eq(requesters.id, bookings.doctorId))
    .innerJoin(specialties, eq(specialties.id, bookings.specialtyId))
    .leftJoin(clinicalNotes, eq(clinicalNotes.bookingId, bookings.id))
    .leftJoin(clinicalNoteVersions, currentNoteVersion)
    .where(and(eq(bookings.patientId, patientId), eq(bookings.kind, 'appointment'), eq(bookings.status, 'completed')))
    .orderBy(desc(bookings.startsAt), desc(bookings.id))
    .limit(1);
  return row;
}
