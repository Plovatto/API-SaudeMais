import type { AfterCommit, Database, Transaction } from '../../database/pg-client.js';
import { conflictError, notFound, unprocessableField } from '../../lib/app-error.js';
import { recordAudit, type Actor } from '../../lib/audit.js';
import type { Clock } from '../../lib/clock.js';
import { currentLocale } from '../../lib/locale-context.js';
import { civilDate, civilDateIn, CLINIC_TIME_ZONE, DAY } from '../../lib/time.js';
import { detectSourceLocale, type FreeText, type FreeTextTranslator } from '../content-translations/content-translations.free-text.js';
import { appointmentNotFound } from '../appointments/appointments.messages.js';
import type { Delivery, NotificationsService } from '../notifications/notifications.service.js';
import { visitRecordConflicts, visitRecordRules } from './visit-records.messages.js';
import type { CarePlan, ClinicalNoteInput, VisitRecord, VisitRecordInput } from './visit-records.model.js';
import {
  activeExamTypes,
  editableUntil,
  fulfilExamRequest,
  fulfilFollowUp,
  insertRecord,
  patientInstructionsOf,
  type NoteTexts,
  type RecordLocales,
  type VisitRecordsRepository,
} from './visit-records.repository.js';

const NOTE_FIELDS = {
  chiefComplaint: 'chief_complaint',
  findings: 'findings',
  plan: 'plan',
  patientInstructions: 'patient_instructions',
} as const satisfies Record<keyof NoteTexts, string>;

const noteKeys = Object.keys(NOTE_FIELDS) as (keyof NoteTexts)[];

const joined = (texts: { [K in keyof NoteTexts]?: string | null | undefined }) =>
  Object.values(texts)
    .filter((text): text is string => Boolean(text))
    .join('\n');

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
  ) {}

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
    await insertRecord(tx, { bookingId, patientId: facts.patientId, specialtyId: facts.specialtyId, dueOn, record, locales, now });
    if (record.note) {
      await recordAudit(tx, { ...actor, action: 'clinical_note.created', entityType: 'clinical_note', entityId: bookingId });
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
    const { note, requests, followUp, completed, isAuthor } = stored;
    const until = editableUntil(completed);
    const noteTexts: FreeText[] = note
      ? noteKeys.map((key) => ({
          entity: 'clinical_note',
          id: bookingId,
          field: NOTE_FIELDS[key],
          text: note[key],
          sourceLocale: note.sourceLocale,
        }))
      : [];
    const translated = await this.freeText.translate([
      ...noteTexts,
      ...requests.map((item) => ({
        entity: 'exam_request' as const,
        id: item.id,
        field: 'note',
        text: item.note,
        sourceLocale: item.noteLocale,
      })),
      ...(followUp
        ? [{ entity: 'follow_up' as const, id: bookingId, field: 'note', text: followUp.note, sourceLocale: followUp.noteLocale }]
        : []),
    ]);
    const textAt = (index: number) => translated[index] ?? null;
    if (note && audited) {
      await recordAudit(this.db, { ...actor, action: 'clinical_note.read', entityType: 'clinical_note', entityId: bookingId });
    }
    const offset = noteTexts.length;
    return {
      note: note
        ? {
            chiefComplaint: textAt(0),
            findings: textAt(1),
            plan: textAt(2),
            patientInstructions: textAt(3),
            createdAt: note.createdAt.toISOString(),
            updatedAt: note.updatedAt.toISOString(),
          }
        : null,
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
      canEdit: isAuthor && until !== null && now < until,
    };
  }

  async updateNote(bookingId: string, actor: Actor, input: ClinicalNoteInput): Promise<VisitRecord> {
    const changes = Object.fromEntries(
      Object.entries(input).map(([key, value]) => [key, value || null]),
    ) as Partial<NoteTexts>;
    await this.db.transaction(async (tx) => {
      const now = this.clock.now();
      const locked = await this.repository.lockForNote(tx, bookingId, actor.actorId);
      if (!locked) throw notFound(appointmentNotFound);
      const until = editableUntil(locked.completed);
      if (!until || now >= until) throw conflictError(visitRecordConflicts.noteLocked);
      const texts: NoteTexts = {
        chiefComplaint: null,
        findings: null,
        plan: null,
        patientInstructions: null,
        ...(locked.note && {
          chiefComplaint: locked.note.chiefComplaint,
          findings: locked.note.findings,
          plan: locked.note.plan,
          patientInstructions: locked.note.patientInstructions,
        }),
        ...changes,
      };
      if (!joined(texts)) throw unprocessableField(visitRecordRules.noteRequired);
      const sourceLocale = (await detectSourceLocale(joined(texts))) ?? currentLocale();
      await this.repository.saveNote(tx, bookingId, texts, sourceLocale, now);
      await recordAudit(tx, {
        ...actor,
        action: locked.note ? 'clinical_note.updated' : 'clinical_note.created',
        entityType: 'clinical_note',
        entityId: bookingId,
      });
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
        entity: 'clinical_note',
        id: bookingId,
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
