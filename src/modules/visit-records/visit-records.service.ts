import type { AfterCommit, Database, Transaction } from '../../database/pg-client.js';
import { conflictError, notFound, unprocessableField } from '../../lib/app-error.js';
import { recordAudit, type Actor } from '../../lib/audit.js';
import type { AuditAction } from '../../database/schema/audit-logs.js';
import { MAX_ADDENDA, MAX_NOTE_VERSIONS } from '../../database/schema/visit-records.js';
import type { Clock } from '../../lib/clock.js';
import { currentLocale } from '../../lib/locale-context.js';
import { civilDate, civilDateIn, CLINIC_TIME_ZONE, DAY } from '../../lib/time.js';
import { detectSourceLocale, type FreeText, type FreeTextTranslator } from '../content-translations/content-translations.free-text.js';
import { appointmentNotFound } from '../appointments/appointments.messages.js';
import { icdAvailable } from '../clinical-lists/clinical-lists.repository.js';
import type { VisitProblems } from '../clinical-lists/clinical-lists.service.js';
import { translateIcdsOf } from '../icd-codes/icd-codes.names.js';
import type { Delivery, NotificationsService } from '../notifications/notifications.service.js';
import { visitRecordConflicts, visitRecordRules } from './visit-records.messages.js';
import type {
  AddendumInput,
  CarePlan,
  ClinicalNoteInput,
  NoteHistory,
  VisitRecord,
  VisitRecordInput,
} from './visit-records.model.js';
import {
  activeExamTypes,
  editableUntil,
  fulfilExamRequest,
  fulfilFollowUp,
  insertRecord,
  NOTE_FIELDS,
  noteFreeTexts,
  noteKeys,
  notesFrom,
  requestNoteText,
  patientInstructionsOf,
  type NoteTexts,
  type RecordLocales,
  type NoteDiagnosisInput,
  type StoredAddendum,
  type StoredDiagnosis,
  type VisitRecordsRepository,
} from './visit-records.repository.js';

const EMPTY_NOTE: NoteTexts = notesFrom([]);

const pickTexts = (note: NoteTexts): NoteTexts => notesFrom(noteKeys.map((key) => note[key]));

const sameTexts = (a: NoteTexts, b: NoteTexts) => noteKeys.every((key) => a[key] === b[key]);

const addendaOpen = (until: Date | null, now: Date, version: number) =>
  until !== null && version > 0 && (now >= until || version >= MAX_NOTE_VERSIONS);

const addendumText = (item: StoredAddendum): FreeText => ({
  entity: 'clinical_note_addendum',
  id: item.id,
  field: 'text',
  text: item.text,
  sourceLocale: item.sourceLocale,
  protectedTerms: [item.author.fullName],
});

const addendumOf = ({ id, author, createdAt }: StoredAddendum, text: string | null) => ({
  id,
  author,
  text,
  createdAt: createdAt.toISOString(),
});

const auditNote = (
  db: Pick<Database, 'insert'>,
  actor: Actor,
  action: AuditAction,
  bookingId: string,
  metadata: Record<string, unknown>,
) => recordAudit(db, { ...actor, action, entityType: 'clinical_note', entityId: bookingId, metadata });

const joined = (texts: { [K in keyof NoteTexts]?: string | null | undefined }) =>
  noteKeys
    .map((key) => texts[key])
    .filter((text): text is string => Boolean(text))
    .join('\n');

const diagnosesOfVersion = (rows: readonly StoredDiagnosis[], version: number) =>
  rows.filter((row) => row.version === version).map(({ icd, verification }) => ({ icd, verification }));

const sameDiagnoses = (a: readonly NoteDiagnosisInput[], b: readonly NoteDiagnosisInput[]) =>
  a.length === b.length &&
  a.every((item, index) => item.icdCodeId === b[index]?.icdCodeId && item.verification === b[index]?.verification);

type DiagnosisChoice = NonNullable<ClinicalNoteInput['diagnoses']>[number];

const toProblems = (choices: readonly DiagnosisChoice[]) =>
  choices
    .filter((choice) => choice.addToProblems !== false)
    .map(({ icdCodeId, verification }) => ({ icdCodeId, verification }));

const chosen = (choices: readonly DiagnosisChoice[]): NoteDiagnosisInput[] =>
  choices.map(({ icdCodeId, verification }) => ({ icdCodeId, verification }));

export interface ProblemRecorder {
  addFromVisit(tx: Transaction, actor: Actor, visit: VisitProblems): Promise<void>;
}

interface Booked {
  bookingId: string;
  patientId: string;
  now: Date;
}

export class VisitRecordsService {
  constructor(
    private readonly db: Database,
    private readonly repository: VisitRecordsRepository,
    private readonly notifications: NotificationsService,
    private readonly freeText: FreeTextTranslator,
    private readonly clock: Clock,
    private readonly problems: ProblemRecorder,
  ) {}

  private async recordDiagnoses(
    tx: Transaction,
    actor: Actor,
    visit: { patientId: string; appointmentId: string; now: Date },
    choices: readonly DiagnosisChoice[],
    saved: readonly string[] = [],
  ) {
    const added = choices.filter((choice) => !saved.includes(choice.icdCodeId));
    if (added.length === 0) return;
    if (!(await icdAvailable(tx, ...added.map((choice) => choice.icdCodeId)))) {
      throw unprocessableField(visitRecordRules.icdUnavailable);
    }
    const diagnoses = toProblems(added);
    if (diagnoses.length > 0) await this.problems.addFromVisit(tx, actor, { ...visit, diagnoses });
  }

  async detectLocales(record: VisitRecordInput | undefined): Promise<RecordLocales | undefined> {
    if (!record) return undefined;
    const [note, followUp, ...examRequests] = await Promise.all([
      record.note ? detectSourceLocale(joined(record.note)) : null,
      detectSourceLocale(record.followUp?.note),
      ...(record.examRequests ?? []).map(({ note: text }) => detectSourceLocale(text)),
    ]);
    return { note: note ?? currentLocale(), followUp, examRequests };
  }

  async saveAtCompletion(
    tx: Transaction,
    bookingId: string,
    actor: Actor,
    record: VisitRecordInput,
    locales: RecordLocales,
    now: Date,
  ): Promise<AfterCommit> {
    const facts = await this.repository.bookingFacts(tx, bookingId);
    if (!facts) throw notFound(appointmentNotFound);
    const requests = record.examRequests ?? [];
    const typeIds = requests.map((item) => item.examTypeId);
    if ((await activeExamTypes(tx, typeIds)) !== typeIds.length) {
      throw unprocessableField(visitRecordRules.examTypeUnavailable);
    }
    const dueOn = record.followUp
      ? civilDate(Date.parse(civilDateIn(CLINIC_TIME_ZONE, now)) + record.followUp.inDays * DAY)
      : null;
    if (record.note) {
      await this.recordDiagnoses(
        tx,
        actor,
        { patientId: facts.patientId, appointmentId: bookingId, now },
        record.note.diagnoses ?? [],
      );
    }
    await insertRecord(tx, {
      bookingId,
      authorId: actor.actorId,
      patientId: facts.patientId,
      specialtyId: facts.specialtyId,
      dueOn,
      record,
      locales,
      now,
    });
    if (record.note) {
      await auditNote(tx, actor, 'clinical_note.created', bookingId, { version: 1 });
    }
    const startsAt = facts.startsAt.toISOString();
    const recipient = { userId: facts.patientId, audienceRole: 'patient' as const, bookingId };
    const deliveries: Delivery[] = [
      ...(requests.length > 0
        ? [{ ...recipient, type: 'exam_requested' as const, params: { startsAt, count: requests.length } }]
        : []),
      ...(dueOn ? [{ ...recipient, type: 'follow_up_suggested' as const, params: { startsAt, dueOn } }] : []),
    ];
    return this.notifications.notify(tx, deliveries);
  }

  async record(bookingId: string, actor: Actor, { audited = true } = {}): Promise<VisitRecord> {
    const now = this.clock.now();
    const stored = await this.repository.find(bookingId, actor.actorId, now, currentLocale());
    if (!stored) throw notFound(appointmentNotFound);
    const { note, addenda, requests, followUp, completed, isAuthor } = stored;
    const until = editableUntil(completed);
    const noteTexts: FreeText[] = note ? noteFreeTexts(note.versionId, note, note.sourceLocale) : [];
    const [translated, diagnoses] = await Promise.all([
      this.freeText.translate([
        ...noteTexts,
        ...addenda.map(addendumText),
        ...requests.map((item) => requestNoteText('exam_request', item.id, item.note, item.noteLocale)),
        ...(followUp ? [requestNoteText('follow_up', bookingId, followUp.note, followUp.noteLocale)] : []),
      ]),
      translateIcdsOf(this.freeText, stored.diagnoses),
    ]);
    const textAt = (index: number) => translated[index] ?? null;
    if ((note || addenda.length > 0) && audited) {
      await auditNote(this.db, actor, 'clinical_note.read', bookingId, { version: note?.version ?? null });
    }
    const offset = noteTexts.length + addenda.length;
    const windowOpen = until !== null && now < until;
    return {
      note: note
        ? {
            ...notesFrom(translated),
            diagnoses: diagnosesOfVersion(diagnoses, note.version),
            version: note.version,
            edited: note.version > 1,
            createdAt: note.createdAt.toISOString(),
            updatedAt: note.updatedAt.toISOString(),
          }
        : null,
      addenda: addenda.map((item, index) => addendumOf(item, textAt(noteTexts.length + index))),
      examRequests: requests.map(({ noteLocale: _locale, ...item }, index) => ({ ...item, note: textAt(offset + index) })),
      followUp: followUp
        ? {
            dueOn: followUp.dueOn,
            specialty: followUp.specialty,
            status: followUp.status,
            note: textAt(offset + requests.length),
          }
        : null,
      editableUntil: until?.toISOString() ?? null,
      canEdit: isAuthor && windowOpen && (note?.version ?? 0) < MAX_NOTE_VERSIONS,
      canAddend: isAuthor && addendaOpen(until, now, note?.version ?? 0) && addenda.length < MAX_ADDENDA,
    };
  }

  async history(bookingId: string, actor: Actor): Promise<NoteHistory> {
    const stored = await this.repository.history(bookingId, actor.actorId, this.clock.now());
    if (!stored) throw notFound(appointmentNotFound);
    const { versions, addenda } = stored;
    const [translated, diagnoses] = await Promise.all([
      this.freeText.translate([
        ...versions.flatMap((item) => noteFreeTexts(item.versionId, item, item.sourceLocale)),
        ...addenda.map(addendumText),
      ]),
      translateIcdsOf(this.freeText, stored.diagnoses),
    ]);
    const fields = noteKeys.length;
    if (versions.length > 0 || addenda.length > 0) {
      await auditNote(this.db, actor, 'clinical_note.history_read', bookingId, {
        versions: versions.length,
        addenda: addenda.length,
      });
    }
    return {
      versions: versions.map((item, index) => ({
        version: item.version,
        author: item.author,
        ...notesFrom(translated.slice(index * fields, (index + 1) * fields)),
        diagnoses: diagnosesOfVersion(diagnoses, item.version),
        createdAt: item.createdAt.toISOString(),
      })),
      addenda: addenda.map((item, index) => addendumOf(item, translated[versions.length * fields + index] ?? null)),
    };
  }

  async addAddendum(bookingId: string, actor: Actor, { text }: AddendumInput): Promise<VisitRecord> {
    const sourceLocale = (await detectSourceLocale(text)) ?? currentLocale();
    await this.db.transaction(async (tx) => {
      const now = this.clock.now();
      const locked = await this.repository.lockForNote(tx, bookingId, actor.actorId);
      if (!locked) throw notFound(appointmentNotFound);
      const until = editableUntil(locked.completed);
      if (!addendaOpen(until, now, locked.note?.version ?? 0)) throw conflictError(visitRecordConflicts.addendumLocked);
      if (locked.addenda >= MAX_ADDENDA) throw conflictError(visitRecordConflicts.addendumLimit);
      const addendumId = await this.repository.addAddendum(tx, { bookingId, authorId: actor.actorId, text, sourceLocale, now });
      await auditNote(tx, actor, 'clinical_note.addendum_created', bookingId, { addendumId });
    });
    return this.record(bookingId, actor, { audited: false });
  }

  async updateNote(bookingId: string, actor: Actor, input: ClinicalNoteInput): Promise<VisitRecord> {
    const { diagnoses: choices, ...textInput } = input;
    const changes = Object.fromEntries(
      Object.entries(textInput).map(([key, value]) => [key, value || null]),
    ) as Partial<NoteTexts>;
    await this.db.transaction(async (tx) => {
      const now = this.clock.now();
      const locked = await this.repository.lockForNote(tx, bookingId, actor.actorId);
      if (!locked) throw notFound(appointmentNotFound);
      const until = editableUntil(locked.completed);
      if (!until || now >= until) throw conflictError(visitRecordConflicts.noteLocked);
      const current = locked.note ? pickTexts(locked.note) : EMPTY_NOTE;
      const texts: NoteTexts = { ...current, ...changes };
      if (!joined(texts)) throw unprocessableField(visitRecordRules.noteRequired);
      const currentDiagnoses = locked.diagnoses.map(({ icd, verification }) => ({ icdCodeId: icd.id, verification }));
      const diagnoses = choices ? chosen(choices) : currentDiagnoses;
      await this.recordDiagnoses(
        tx,
        actor,
        { patientId: locked.patientId, appointmentId: bookingId, now },
        choices ?? [],
        currentDiagnoses.map((diagnosis) => diagnosis.icdCodeId),
      );
      if (locked.note && sameTexts(current, texts) && sameDiagnoses(currentDiagnoses, diagnoses)) return;
      const version = (locked.note?.version ?? 0) + 1;
      if (version > MAX_NOTE_VERSIONS) throw conflictError(visitRecordConflicts.versionLimit);
      const sourceLocale = (await detectSourceLocale(joined(texts))) ?? currentLocale();
      await this.repository.saveNoteVersion(tx, {
        bookingId,
        authorId: actor.actorId,
        version,
        texts,
        diagnoses,
        sourceLocale,
        now,
      });
      await auditNote(tx, actor, locked.note ? 'clinical_note.updated' : 'clinical_note.created', bookingId, { version });
    });
    return this.record(bookingId, actor, { audited: false });
  }

  async carePlan(patientId: string): Promise<CarePlan> {
    const { exams, followUps } = await this.repository.carePlan(patientId, this.clock.now(), currentLocale());
    const translated = await this.freeText.translate([
      ...exams.map((item) => ({
        entity: 'exam_request' as const,
        id: item.id,
        field: 'note',
        text: item.note,
        sourceLocale: item.noteLocale,
        protectedTerms: [item.doctor.fullName],
      })),
      ...followUps.map((item) => ({
        entity: 'follow_up' as const,
        id: item.id,
        field: 'note',
        text: item.note,
        sourceLocale: item.noteLocale,
        protectedTerms: [item.doctor.fullName],
      })),
    ]);
    return {
      examRequests: exams.map(({ noteLocale: _locale, requestedAt, ...item }, index) => ({
        ...item,
        requestedAt: requestedAt.toISOString(),
        note: translated[index] ?? null,
      })),
      followUps: followUps.map(({ noteLocale: _locale, ...item }, index) => ({
        ...item,
        note: translated[exams.length + index] ?? null,
      })),
    };
  }

  async patientInstructions(bookingId: string, names: readonly string[]): Promise<string | null> {
    const stored = await patientInstructionsOf(this.db, bookingId);
    if (!stored) return null;
    const [text] = await this.freeText.translate([
      {
        entity: 'clinical_note_version',
        id: stored.versionId,
        field: NOTE_FIELDS.patientInstructions,
        text: stored.text,
        sourceLocale: stored.locale,
        protectedTerms: names,
      },
    ]);
    return text ?? null;
  }

  async fulfilExam(tx: Transaction, requestId: string, examTypeId: string, booked: Booked): Promise<void> {
    if (!(await fulfilExamRequest(tx, examTypeId, { id: requestId, ...booked }))) {
      throw unprocessableField(visitRecordRules.examRequestUnavailable);
    }
  }

  async fulfilFollowUp(tx: Transaction, followUpId: string, specialtyId: string, booked: Booked): Promise<void> {
    if (!(await fulfilFollowUp(tx, specialtyId, { id: followUpId, ...booked }))) {
      throw unprocessableField(visitRecordRules.followUpUnavailable);
    }
  }
}
