import { and, eq } from 'drizzle-orm';
import type { Database, Transaction } from '../../database/pg-client.js';
import type { PrescriptionItem } from '../../database/schema/clinical-documents.js';
import { allergies, medications, problems, type EntrySource } from '../../database/schema/clinical-lists.js';
import { conflictError, notFound, unprocessableField } from '../../lib/app-error.js';
import { recordAudit, type Actor } from '../../lib/audit.js';
import type { AuditAction } from '../../database/schema/audit-logs.js';
import type { DiagnosisVerification } from '../../database/schema/icd-codes.js';
import type { Clock } from '../../lib/clock.js';
import { withConstraintConflicts } from '../../lib/constraint-conflicts.js';
import { currentLocale } from '../../lib/locale-context.js';
import { DEFAULT_LOCALE } from '../../lib/locale.js';
import type { Page } from '../../lib/pagination.js';
import { civilDate, civilDateIn, CLINIC_TIME_ZONE, DAY } from '../../lib/time.js';
import { detectSourceLocale, FreeTextBatch, type FreeTextTranslator } from '../content-translations/content-translations.free-text.js';
import { translateIcdsOf } from '../icd-codes/icd-codes.names.js';
import { hasCareLink, openChart, type ChartSection } from '../patient-chart/patient-chart.repository.js';
import { forbidden } from '../patient-chart/patient-chart.service.js';
import { doctorMayRead, noteFreeTexts, notesFrom, requestNoteText } from '../visit-records/visit-records.repository.js';
import { clinicalListConflicts, clinicalListRules, entryNotFound } from './clinical-lists.messages.js';
import type {
  Allergy,
  AllergyInput,
  AllergyListQuery,
  AllergyState,
  AllergyStatusInput,
  AllergyUpdate,
  ClinicalSummary,
  Medication,
  MedicationInput,
  MedicationListQuery,
  MedicationUpdate,
  PatientHealth,
  Problem,
  ProblemInput,
  ProblemListQuery,
  ProblemUpdate,
} from './clinical-lists.model.js';
import { SUMMARY_LIMIT } from './clinical-lists.model.js';
import {
  activeOf,
  allergyStateOf,
  clearAllergyStatement,
  confirmReported,
  currentAllergy,
  currentMedication,
  currentProblem,
  entryExists,
  icdAvailable,
  insertProblem,
  lastCompletedVisit,
  lockPatientLists,
  medicationInUseNamed,
  medicationStatusWhere,
  ownAppointment,
  pageFrom,
  pendingExamRequests,
  pendingFollowUps,
  problemStatusWhere,
  removeEntry,
  selectAllergies,
  selectMedications,
  selectProblems,
  setNoKnownAllergies,
  stopPrescribed,
  updateReported,
  type AllergyRow,
  type EntryScope,
  type MedicationRow,
  type ProblemRow,
} from './clinical-lists.repository.js';

const allergyConflicts = { allergies_patient_id_substance_key: clinicalListConflicts.duplicateAllergy };
const problemConflicts = {
  problems_patient_id_icd_code_id_key: clinicalListConflicts.duplicateProblem,
  problems_resolution_check: clinicalListRules.dateOrder,
};
const medicationConflicts = {
  medications_stop_check: clinicalListRules.dateOrder,
  medications_end_check: clinicalListRules.dateOrder,
};

const auditedSnapshot = { isolationLevel: 'repeatable read' } as const;

export interface Writer {
  actor: Actor;
  patientId: string;
  source: EntrySource;
}

export interface VisitProblems {
  patientId: string;
  appointmentId: string;
  now: Date;
  diagnoses: readonly { icdCodeId: string; verification: DiagnosisVerification }[];
}

export interface PrescribedMedications {
  documentId: string;
  patientId: string;
  now: Date;
  items: readonly PrescriptionItem[];
}

export type MedicationRecorder = Pick<ClinicalListsService, 'addFromPrescription' | 'stopFromPrescription'>;

type Kind = 'allergy' | 'medication' | 'problem';

const lastDayOf = (startedOn: string, days: number | undefined) =>
  days === undefined ? null : civilDate(Date.parse(startedOn) + (days - 1) * DAY);

const tables = { allergy: allergies, medication: medications, problem: problems } as const;

const iso = (date: Date) => date.toISOString();

const blank = (value: string | undefined): string | null | undefined => (value === undefined ? undefined : value || null);

const defined = (changes: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined));

const joined = (...texts: (string | null | undefined)[]) => texts.filter(Boolean).join('\n');

function reportedOf<R extends AllergyRow | MedicationRow>(row: R) {
  const { confirmedById, confirmerName, confirmedAt, createdAt, updatedAt, sourceLocale: _locale, ...rest } = row;
  return {
    ...rest,
    confirmedBy: confirmedById ? { id: confirmedById, fullName: confirmerName ?? '' } : null,
    confirmedAt: confirmedAt ? iso(confirmedAt) : null,
    createdAt: iso(createdAt),
    updatedAt: iso(updatedAt),
  };
}

const problemOf = ({ createdAt, updatedAt, ...row }: ProblemRow): Problem => ({
  ...row,
  createdAt: iso(createdAt),
  updatedAt: iso(updatedAt),
});

export class ClinicalListsService {
  constructor(
    private readonly db: Database,
    private readonly freeText: FreeTextTranslator,
    private readonly clock: Clock,
  ) {}

  private today(): string {
    return civilDateIn(CLINIC_TIME_ZONE, this.clock.now());
  }

  private ensurePast(...days: (string | null | undefined)[]): void {
    const today = this.today();
    if (days.some((day) => day && day > today)) throw unprocessableField(clinicalListRules.futureDate);
  }

  private ensureClosed(open: boolean, end: string | undefined): void {
    if (open && end !== undefined) throw unprocessableField(clinicalListRules.endWithoutClose);
  }

  private ensureOrder(start: string | null | undefined, end: string | null | undefined): void {
    if (start && end && end < start) throw unprocessableField(clinicalListRules.dateOrder);
  }

  private async translateAllergies(rows: readonly AllergyRow[]): Promise<Allergy[]> {
    const batch = new FreeTextBatch();
    const fields = rows.map((row) => {
      const shared = { entity: 'allergy' as const, id: row.id, sourceLocale: row.sourceLocale };
      return {
        substance: batch.add({ ...shared, field: 'substance', text: row.substance }),
        reaction: batch.add({ ...shared, field: 'reaction', text: row.reaction }),
      };
    });
    await batch.translate(this.freeText);
    return rows.map((row, index) => ({
      ...reportedOf(row),
      substance: fields[index]?.substance() ?? row.substance,
      reaction: fields[index]?.reaction() ?? null,
    }));
  }

  private async translateMedications(rows: readonly MedicationRow[]): Promise<Medication[]> {
    const batch = new FreeTextBatch();
    const fields = rows.map((row) => {
      const shared = { entity: 'medication' as const, id: row.id, protectedTerms: [row.name] };
      return {
        instructions: batch.add({ ...shared, field: 'instructions', text: row.instructions, sourceLocale: row.sourceLocale }),
        dose: batch.add({ ...shared, field: 'dose', text: row.dose, sourceLocale: null, authorLocale: row.sourceLocale }),
      };
    });
    await batch.translate(this.freeText);
    return rows.map((row, index) => ({
      ...reportedOf(row),
      instructions: fields[index]?.instructions() ?? null,
      dose: fields[index]?.dose() ?? null,
    }));
  }

  private async readChart<T>(patientId: string, actor: Actor, section: ChartSection, read: (tx: Transaction) => Promise<T>) {
    const now = this.clock.now();
    const found = await this.db.transaction(async (tx) => {
      if (!(await openChart(tx, patientId, actor, now, section))) return undefined;
      return { value: await read(tx) };
    }, auditedSnapshot);
    if (!found) throw forbidden();
    return found.value;
  }

  private write<T>(writer: Writer, work: (tx: Transaction, now: Date) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      const now = this.clock.now();
      if (writer.source === 'doctor' && !(await hasCareLink(tx, writer.actor.actorId, writer.patientId, now))) {
        throw forbidden();
      }
      return work(tx, now);
    });
  }

  private audit(tx: Transaction, writer: Writer, action: AuditAction, entityType: string, entityId: string) {
    return recordAudit(tx, { ...writer.actor, action, entityType, entityId, metadata: { patientId: writer.patientId } });
  }

  private scopeOf(writer: Writer, id: string): EntryScope {
    return {
      id,
      patientId: writer.patientId,
      ...(writer.source === 'patient' && { ownReportOf: writer.actor.actorId }),
    };
  }

  private async missing(tx: Transaction, kind: Kind, scope: EntryScope): Promise<never> {
    if (scope.ownReportOf && (await entryExists(tx, tables[kind], scope))) {
      throw conflictError(clinicalListConflicts.alreadyConfirmed);
    }
    throw notFound(entryNotFound);
  }

  private async allergy(id: string): Promise<Allergy> {
    const [row] = await selectAllergies(this.db, eq(allergies.id, id), { limit: 1 });
    if (!row) throw notFound(entryNotFound);
    const [allergy] = await this.translateAllergies([row]);
    if (!allergy) throw notFound(entryNotFound);
    return allergy;
  }

  private async medication(id: string): Promise<Medication> {
    const [row] = await selectMedications(this.db, eq(medications.id, id), { limit: 1 });
    if (!row) throw notFound(entryNotFound);
    const [medication] = await this.translateMedications([row]);
    if (!medication) throw notFound(entryNotFound);
    return medication;
  }

  private async translateProblems(rows: readonly ProblemRow[]): Promise<Problem[]> {
    return (await translateIcdsOf(this.freeText, rows)).map(problemOf);
  }

  private async problem(id: string): Promise<Problem> {
    const [row] = await selectProblems(this.db, eq(problems.id, id), { limit: 1 });
    if (!row) throw notFound(entryNotFound);
    const [problem] = await this.translateProblems([row]);
    if (!problem) throw notFound(entryNotFound);
    return problem;
  }

  async summary(patientId: string, actor: Actor): Promise<ClinicalSummary> {
    const now = this.clock.now();
    const locale = currentLocale();
    const read = await this.readChart(patientId, actor, 'clinical_summary', async (tx) => {
      const mayRead = await doctorMayRead(tx, actor.actorId, patientId, now);
      const scope = { patientId, doctorId: actor.actorId, mayRead, now, locale };
      const visit = await lastCompletedVisit(tx, patientId, locale);
      const own = visit?.doctor.id === actor.actorId;
      const showNote = Boolean(visit?.hasNote) && (own || mayRead);
      if (visit && showNote) {
        await recordAudit(tx, {
          ...actor,
          action: 'clinical_note.read',
          entityType: 'clinical_note',
          entityId: visit.appointmentId,
        });
      }
      return {
        state: await allergyStateOf(tx, patientId),
        allergies: await selectAllergies(tx, activeOf(allergies, patientId), { limit: SUMMARY_LIMIT }),
        problems: await selectProblems(tx, problemStatusWhere(patientId, 'active'), { limit: SUMMARY_LIMIT }),
        medications: await selectMedications(tx, medicationStatusWhere(patientId, 'in_use'), { limit: SUMMARY_LIMIT }),
        exams: await pendingExamRequests(tx, scope),
        followUps: await pendingFollowUps(tx, scope),
        visit,
        own,
        showNote,
      };
    });
    const { visit } = read;
    const pendingTexts = [
      ...read.exams.map((item) => requestNoteText('exam_request', item.id, item.note, item.noteLocale)),
      ...read.followUps.map((item) => requestNoteText('follow_up', item.id, item.note, item.noteLocale)),
      ...(visit?.versionId && read.showNote ? noteFreeTexts(visit.versionId, visit, visit.sourceLocale ?? DEFAULT_LOCALE) : []),
    ];
    const [allergyItems, medicationItems, problemItems, texts] = await Promise.all([
      this.translateAllergies(read.allergies),
      this.translateMedications(read.medications),
      this.translateProblems(read.problems),
      this.freeText.translate(pendingTexts),
    ]);
    const today = civilDateIn(CLINIC_TIME_ZONE, now);
    const followUpOffset = read.exams.length;
    const noteOffset = followUpOffset + read.followUps.length;
    return {
      allergies: { state: read.state, items: allergyItems },
      problems: {
        confirmed: problemItems.filter((item) => item.verification === 'confirmed'),
        hypotheses: problemItems.filter((item) => item.verification === 'hypothesis'),
      },
      medications: medicationItems,
      pending: {
        examRequests: read.exams.map(({ noteLocale: _locale, requestedAt, status, ...item }, index) => ({
          ...item,
          requestedAt: iso(requestedAt),
          status: status === 'done' ? 'awaiting_result' : status,
          note: texts[index] ?? null,
        })),
        followUps: read.followUps.map(({ noteLocale: _locale, ...item }, index) => ({
          ...item,
          overdue: item.dueOn < today,
          note: texts[followUpOffset + index] ?? null,
        })),
      },
      lastVisit: visit
        ? {
            appointmentId: visit.appointmentId,
            startsAt: iso(visit.startsAt),
            doctor: visit.doctor,
            specialty: visit.specialty,
            own: read.own,
            note: read.showNote ? notesFrom(texts.slice(noteOffset)) : null,
            noteHidden: visit.hasNote && !read.showNote,
          }
        : null,
    };
  }

  async allergies(patientId: string, query: AllergyListQuery, actor: Actor): Promise<Page<Allergy>> {
    const page = await this.readChart(patientId, actor, 'allergies', (tx) =>
      pageFrom(tx, allergies, activeOf(allergies, patientId), query, selectAllergies),
    );
    return { ...page, items: await this.translateAllergies(page.items) };
  }

  async problems(patientId: string, { status, ...query }: ProblemListQuery, actor: Actor): Promise<Page<Problem>> {
    const page = await this.readChart(patientId, actor, 'problems', (tx) =>
      pageFrom(tx, problems, problemStatusWhere(patientId, status), query, selectProblems),
    );
    return { ...page, items: await this.translateProblems(page.items) };
  }

  async medications(patientId: string, { status, ...query }: MedicationListQuery, actor: Actor): Promise<Page<Medication>> {
    const page = await this.readChart(patientId, actor, 'medications', (tx) =>
      pageFrom(tx, medications, medicationStatusWhere(patientId, status), query, selectMedications),
    );
    return { ...page, items: await this.translateMedications(page.items) };
  }

  async health(patientId: string): Promise<PatientHealth> {
    const read = await this.db.transaction(
      async (tx) => ({
        state: await allergyStateOf(tx, patientId),
        allergies: await selectAllergies(tx, activeOf(allergies, patientId), { limit: SUMMARY_LIMIT }),
        problems: await selectProblems(
          tx,
          and(problemStatusWhere(patientId, 'active'), eq(problems.verification, 'confirmed')),
          { limit: SUMMARY_LIMIT },
        ),
        medications: await selectMedications(tx, medicationStatusWhere(patientId, 'in_use'), { limit: SUMMARY_LIMIT }),
      }),
      auditedSnapshot,
    );
    return {
      allergies: { state: read.state, items: await this.translateAllergies(read.allergies) },
      problems: await this.translateProblems(read.problems),
      medications: await this.translateMedications(read.medications),
    };
  }

  async addAllergy(writer: Writer, input: AllergyInput): Promise<Allergy> {
    const reaction = input.reaction || null;
    const sourceLocale = (await detectSourceLocale(joined(input.substance, reaction))) ?? currentLocale();
    const id = await this.write(writer, async (tx, now) => {
      await lockPatientLists(tx, writer.patientId);
      const [row] = await withConstraintConflicts(
        () =>
          tx
            .insert(allergies)
            .values({
              ...input,
              reaction,
              ...this.recorded(writer, now),
              sourceLocale,
            })
            .returning({ id: allergies.id }),
        allergyConflicts,
      );
      if (!row) throw notFound(entryNotFound);
      await clearAllergyStatement(tx, writer.patientId);
      await this.audit(tx, writer, 'allergy.created', 'allergy', row.id);
      return row.id;
    });
    return this.allergy(id);
  }

  private recorded(writer: Writer, now: Date) {
    const confirmed = writer.source === 'doctor' ? { confirmedBy: writer.actor.actorId, confirmedAt: now } : {};
    return {
      patientId: writer.patientId,
      source: writer.source,
      recordedBy: writer.actor.actorId,
      ...confirmed,
      createdAt: now,
      updatedAt: now,
    };
  }

  async updateAllergy(writer: Writer, id: string, input: AllergyUpdate): Promise<Allergy> {
    const scope = this.scopeOf(writer, id);
    await this.write(writer, async (tx, now) => {
      await lockPatientLists(tx, writer.patientId);
      const current = await currentAllergy(tx, scope);
      if (!current) return this.missing(tx, 'allergy', scope);
      const reaction = blank(input.reaction);
      const texts = { substance: input.substance ?? current.substance, reaction: reaction === undefined ? current.reaction : reaction };
      const changed = input.substance !== undefined || reaction !== undefined;
      const sourceLocale = changed ? ((await detectSourceLocale(joined(texts.substance, texts.reaction))) ?? currentLocale()) : undefined;
      const updated = await withConstraintConflicts(
        () =>
          updateReported(tx, allergies, scope, defined({ ...input, reaction, sourceLocale, updatedAt: now })),
        allergyConflicts,
      );
      if (!updated) return this.missing(tx, 'allergy', scope);
      await this.audit(tx, writer, 'allergy.updated', 'allergy', id);
    });
    return this.allergy(id);
  }

  async confirmAllergy(writer: Writer, id: string): Promise<Allergy> {
    await this.confirm(writer, 'allergy', id);
    return this.allergy(id);
  }

  async confirmMedication(writer: Writer, id: string): Promise<Medication> {
    await this.confirm(writer, 'medication', id);
    return this.medication(id);
  }

  private confirm(writer: Writer, kind: 'allergy' | 'medication', id: string): Promise<void> {
    const scope = this.scopeOf(writer, id);
    return this.write(writer, async (tx, now) => {
      if (!(await confirmReported(tx, tables[kind], scope, writer.actor.actorId, now))) {
        if (await entryExists(tx, tables[kind], scope)) return;
        throw notFound(entryNotFound);
      }
      await this.audit(tx, writer, kind === 'allergy' ? 'allergy.confirmed' : 'medication.confirmed', kind, id);
    });
  }

  async remove(writer: Writer, kind: Kind, id: string): Promise<void> {
    const scope = this.scopeOf(writer, id);
    await this.write(writer, async (tx, now) => {
      if (kind === 'allergy') await lockPatientLists(tx, writer.patientId);
      if (!(await removeEntry(tx, tables[kind], scope, writer.actor.actorId, now))) return this.missing(tx, kind, scope);
      await this.audit(tx, writer, `${kind}.removed`, kind, id);
    });
  }

  async setAllergyStatus(writer: Writer, { status }: AllergyStatusInput): Promise<{ state: AllergyState }> {
    return this.write(writer, async (tx, now) => {
      await lockPatientLists(tx, writer.patientId);
      if (status === 'no_known_allergies') {
        if ((await tx.$count(allergies, activeOf(allergies, writer.patientId))) > 0) {
          throw conflictError(clinicalListConflicts.allergiesRecorded);
        }
        await setNoKnownAllergies(tx, writer.patientId, { id: writer.actor.actorId, source: writer.source }, now);
      } else {
        await clearAllergyStatement(tx, writer.patientId);
      }
      await recordAudit(tx, {
        ...writer.actor,
        action: 'allergy_statement.updated',
        entityType: 'user',
        entityId: writer.patientId,
        metadata: { status },
      });
      return { state: await allergyStateOf(tx, writer.patientId) };
    });
  }

  async addProblem(writer: Writer, input: ProblemInput): Promise<Problem> {
    this.ensurePast(input.onsetOn);
    const id = await this.write(writer, async (tx, now) => {
      if (!(await icdAvailable(tx, input.icdCodeId))) throw unprocessableField(clinicalListRules.icdUnavailable);
      if (
        input.originAppointmentId &&
        !(await ownAppointment(tx, input.originAppointmentId, writer.patientId, writer.actor.actorId))
      ) {
        throw unprocessableField(clinicalListRules.originUnavailable);
      }
      const [row] = await withConstraintConflicts(
        () =>
          insertProblem(tx, {
            patientId: writer.patientId,
            icdCodeId: input.icdCodeId,
            verification: input.verification,
            onsetOn: input.onsetOn ?? null,
            originBookingId: input.originAppointmentId ?? null,
            recordedBy: writer.actor.actorId,
            now,
          }),
        problemConflicts,
      );
      if (!row) throw notFound(entryNotFound);
      await this.audit(tx, writer, 'problem.created', 'problem', row.id);
      return row.id;
    });
    return this.problem(id);
  }

  async addFromVisit(tx: Transaction, actor: Actor, visit: VisitProblems): Promise<void> {
    const writer: Writer = { actor, patientId: visit.patientId, source: 'doctor' };
    for (const { icdCodeId, verification } of visit.diagnoses) {
      const [row] = await insertProblem(
        tx,
        {
          patientId: visit.patientId,
          icdCodeId,
          verification,
          onsetOn: null,
          originBookingId: visit.appointmentId,
          recordedBy: actor.actorId,
          now: visit.now,
        },
        { skipDuplicate: true },
      );
      if (row) await this.audit(tx, writer, 'problem.created', 'problem', row.id);
    }
  }

  async updateProblem(writer: Writer, id: string, input: ProblemUpdate): Promise<Problem> {
    this.ensurePast(input.onsetOn, input.resolvedOn);
    const scope = this.scopeOf(writer, id);
    await this.write(writer, async (tx, now) => {
      const current = await currentProblem(tx, scope);
      if (!current) throw notFound(entryNotFound);
      const status = input.clinicalStatus ?? current.clinicalStatus;
      this.ensureClosed(status === 'active', input.resolvedOn);
      const resolvedOn = status === 'active' ? null : (input.resolvedOn ?? current.resolvedOn ?? this.today());
      const onsetOn = input.onsetOn === undefined ? current.onsetOn : input.onsetOn;
      this.ensureOrder(onsetOn, resolvedOn);
      await withConstraintConflicts(
        () =>
          tx
            .update(problems)
            .set(defined({ verification: input.verification, onsetOn, clinicalStatus: status, resolvedOn, updatedAt: now }))
            .where(and(eq(problems.id, id), activeOf(problems, writer.patientId))),
        problemConflicts,
      );
      await this.audit(tx, writer, 'problem.updated', 'problem', id);
    });
    return this.problem(id);
  }

  async addMedication(writer: Writer, input: MedicationInput): Promise<Medication> {
    this.ensurePast(input.startedOn);
    const instructions = input.instructions || null;
    const sourceLocale = (await detectSourceLocale(instructions)) ?? currentLocale();
    const id = await this.write(writer, async (tx, now) => {
      const [row] = await tx
        .insert(medications)
        .values({
          name: input.name,
          dose: input.dose || null,
          instructions,
          startedOn: input.startedOn ?? null,
          status: 'in_use',
          ...this.recorded(writer, now),
          sourceLocale,
        })
        .returning({ id: medications.id });
      if (!row) throw notFound(entryNotFound);
      await this.audit(tx, writer, 'medication.created', 'medication', row.id);
      return row.id;
    });
    return this.medication(id);
  }

  async addFromPrescription(tx: Transaction, actor: Actor, prescription: PrescribedMedications): Promise<void> {
    const { documentId, patientId, now, items } = prescription;
    const writer: Writer = { actor, patientId, source: 'doctor' };
    const startedOn = civilDateIn(CLINIC_TIME_ZONE, now);
    await lockPatientLists(tx, patientId);
    for (const { medication, dosage, days } of items) {
      const endsOn = lastDayOf(startedOn, days);
      const sourceLocale = (await detectSourceLocale(dosage)) ?? currentLocale();
      const current = await medicationInUseNamed(tx, patientId, medication);
      if (current) {
        const confirming = current.confirmedBy === null;
        await tx
          .update(medications)
          .set({
            instructions: dosage,
            endsOn,
            sourceLocale,
            ...(confirming && { confirmedBy: actor.actorId, confirmedAt: now }),
            ...(current.originDocumentId && { originDocumentId: documentId }),
            updatedAt: now,
          })
          .where(eq(medications.id, current.id));
        await this.audit(tx, writer, 'medication.updated', 'medication', current.id);
        if (confirming) await this.audit(tx, writer, 'medication.confirmed', 'medication', current.id);
        continue;
      }
      const [row] = await tx
        .insert(medications)
        .values({
          name: medication,
          dose: null,
          instructions: dosage,
          startedOn,
          status: 'in_use',
          endsOn,
          originDocumentId: documentId,
          ...this.recorded(writer, now),
          sourceLocale,
        })
        .returning({ id: medications.id });
      if (row) await this.audit(tx, writer, 'medication.created', 'medication', row.id);
    }
  }

  async stopFromPrescription(tx: Transaction, actor: Actor, documentId: string, now: Date): Promise<void> {
    for (const { id, patientId } of await stopPrescribed(tx, documentId, civilDateIn(CLINIC_TIME_ZONE, now), now)) {
      await this.audit(tx, { actor, patientId, source: 'doctor' }, 'medication.updated', 'medication', id);
    }
  }

  async updateMedication(writer: Writer, id: string, input: MedicationUpdate): Promise<Medication> {
    this.ensurePast(input.startedOn, input.stoppedOn);
    const scope = this.scopeOf(writer, id);
    await this.write(writer, async (tx, now) => {
      const current = await currentMedication(tx, scope);
      if (!current) return this.missing(tx, 'medication', scope);
      const status = input.status ?? current.status;
      this.ensureClosed(status === 'in_use', input.stoppedOn);
      const stoppedOn = status === 'in_use' ? null : (input.stoppedOn ?? current.stoppedOn ?? this.today());
      const startedOn = input.startedOn === undefined ? current.startedOn : input.startedOn;
      this.ensureOrder(startedOn, stoppedOn);
      const instructions = blank(input.instructions);
      const sourceLocale =
        instructions === undefined ? undefined : ((await detectSourceLocale(instructions)) ?? currentLocale());
      const updated = await withConstraintConflicts(
        () =>
          updateReported(
            tx,
            medications,
            scope,
            defined({
              name: input.name,
              dose: blank(input.dose),
              instructions,
              sourceLocale,
              startedOn,
              status,
              stoppedOn,
              updatedAt: now,
            }),
          ),
        medicationConflicts,
      );
      if (!updated) return this.missing(tx, 'medication', scope);
      await this.audit(tx, writer, 'medication.updated', 'medication', id);
    });
    return this.medication(id);
  }
}
