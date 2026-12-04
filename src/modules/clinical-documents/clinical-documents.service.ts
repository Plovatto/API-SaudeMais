import { and, type SQL } from 'drizzle-orm';
import { runAfterCommit } from '../../database/pg-client.js';
import type { ClinicalDocumentPayload } from '../../database/schema/clinical-documents.js';
import { signableDocumentKinds } from '../../database/schema/document-signatures.js';
import { conflictError, invalidData, notFound } from '../../lib/app-error.js';
import { maskedCpfOrNull } from '../../lib/cpf.js';
import type { Actor } from '../../lib/audit.js';
import type { Clock } from '../../lib/clock.js';
import type { Locale } from '../../lib/locale.js';
import type { Page, Pagination } from '../../lib/pagination.js';
import { civilDate, civilDateIn, CLINIC_TIME_ZONE, DAY } from '../../lib/time.js';
import { appointmentNotFound } from '../appointments/appointments.messages.js';
import type { MedicationRecorder } from '../clinical-lists/clinical-lists.service.js';
import type { FreeTextTranslator } from '../content-translations/content-translations.free-text.js';
import { documentDigest } from '../document-signing/document-signing.crypto.js';
import { requestSignature } from '../document-signing/document-signing.repository.js';
import { deliveredOnSignature, prescribedItems } from '../document-signing/document-signing.service.js';
import type { SignatureVerifier } from '../document-signing/document-signing.verifier.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import { documentConflicts, documentNotFound, documentRules } from './clinical-documents.messages.js';
import {
  CERTIFICATE_START_WINDOW_DAYS,
  MAX_DOCUMENTS_PER_APPOINTMENT,
  type ClinicalDocument,
  type DocumentVerification,
  type IssueDocumentInput,
} from './clinical-documents.model.js';
import { documentFileName, renderDocumentPdf } from './clinical-documents.pdf.js';
import { withheldContent, withheldUntilSigned } from './clinical-documents.release.js';
import { localizeDocuments } from './clinical-documents.texts.js';
import {
  ofBooking,
  ofDoctor,
  ofPatient,
  withId,
  type ClinicalDocumentsRepository,
  type IssuableAppointment,
} from './clinical-documents.repository.js';

const releasedToPatient = (document: ClinicalDocument): ClinicalDocument =>
  document.kind === 'prescription' && withheldUntilSigned(document.kind, document.content, document.signature.status)
    ? { ...document, content: withheldContent(document.content) }
    : document;

const issuable = ({ status, startsAt }: IssuableAppointment, now: Date) =>
  status === 'completed' || (status === 'confirmed' && startsAt <= now);

function payloadOf({ kind, content }: IssueDocumentInput, appointment: IssuableAppointment): ClinicalDocumentPayload {
  const day = civilDateIn(CLINIC_TIME_ZONE, appointment.startsAt);
  switch (kind) {
    case 'prescription':
      return content;
    case 'certificate': {
      const lastStart = civilDate(Date.parse(day) + CERTIFICATE_START_WINDOW_DAYS * DAY);
      if (content.startDate < day || content.startDate > lastStart) {
        throw invalidData({ 'content.startDate': documentRules.startDateRange });
      }
      return content;
    }
    case 'attendance_declaration': {
      const startsAt = content.startsAt ? new Date(content.startsAt) : appointment.startsAt;
      const endsAt = content.endsAt ? new Date(content.endsAt) : appointment.endsAt;
      const onDay = (instant: Date) => civilDateIn(CLINIC_TIME_ZONE, instant) === day;
      if (!onDay(startsAt)) throw invalidData({ 'content.startsAt': documentRules.sameDay });
      if (!onDay(endsAt)) throw invalidData({ 'content.endsAt': documentRules.sameDay });
      return { startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), note: content.note };
    }
  }
}

export class ClinicalDocumentsService {
  constructor(
    private readonly repository: ClinicalDocumentsRepository,
    private readonly notifications: NotificationsService,
    private readonly clock: Clock,
    private readonly appUrl: string,
    private readonly verifier: SignatureVerifier,
    private readonly medications: MedicationRecorder,
    private readonly freeText: FreeTextTranslator,
  ) {}

  async issue(bookingId: string, actor: Actor, input: IssueDocumentInput, locale: Locale): Promise<ClinicalDocument> {
    const { id, afterCommit } = await this.repository.transaction(async (tx) => {
      const appointment = await this.repository.appointment(bookingId, actor.actorId, tx);
      if (!appointment) throw notFound(appointmentNotFound);
      const now = this.clock.now();
      if (!issuable(appointment, now)) throw conflictError(documentConflicts.notIssuable);
      if ((await this.repository.countFor(tx, bookingId)) >= MAX_DOCUMENTS_PER_APPOINTMENT) {
        throw conflictError(documentConflicts.limit);
      }
      const facts = await this.repository.insert(
        tx,
        {
          bookingId,
          doctorId: actor.actorId,
          patientId: appointment.patientId,
          kind: input.kind,
          payload: payloadOf(input, appointment),
          locale,
          issuedAt: now,
        },
        actor,
      );
      if ((signableDocumentKinds as readonly string[]).includes(facts.kind)) {
        const signer = await this.repository.signer(tx, actor.actorId);
        await requestSignature(tx, {
          documentId: facts.id,
          digest: documentDigest({ ...facts, signer }),
          signer,
          requestedAt: now,
        });
      }
      const held = deliveredOnSignature(facts.kind, facts.payload);
      const items = prescribedItems(facts.kind, facts.payload);
      if (!held && items.length > 0) {
        await this.medications.addFromPrescription(tx, actor, {
          documentId: facts.id,
          patientId: appointment.patientId,
          now,
          items,
        });
      }
      const afterCommit = held
        ? undefined
        : await this.notifications.notify(tx, [
            {
              userId: appointment.patientId,
              audienceRole: 'patient',
              type: 'document_issued',
              bookingId,
              params: { kind: input.kind, startsAt: appointment.startsAt.toISOString() },
            },
          ]);
      return { id: facts.id, afterCommit };
    });
    runAfterCommit(afterCommit);
    return this.doctorDocument(id, actor.actorId);
  }

  async appointmentDocuments(bookingId: string, doctorId: string, pagination: Pagination): Promise<Page<ClinicalDocument>> {
    if (!(await this.repository.appointment(bookingId, doctorId))) throw notFound(appointmentNotFound);
    return this.localizedPage(await this.repository.page(and(ofBooking(bookingId), ofDoctor(doctorId)), pagination));
  }

  async patientDocuments(
    patientId: string,
    { bookingId, ...pagination }: Pagination & { bookingId?: string | undefined },
  ): Promise<Page<ClinicalDocument>> {
    const page = await this.repository.page(
      and(ofPatient(patientId), bookingId ? ofBooking(bookingId) : undefined),
      pagination,
    );
    return this.localizedPage({ ...page, items: page.items.map(releasedToPatient) });
  }

  async revoke(id: string, actor: Actor, reason: string): Promise<ClinicalDocument> {
    const ofMine = and(withId(id), ofDoctor(actor.actorId));
    await this.repository.transaction(async (tx) => {
      const now = this.clock.now();
      if ((await this.repository.revoke(tx, ofMine, reason, now, actor)) > 0) {
        await this.medications.stopFromPrescription(tx, actor, id, now);
        return;
      }
      const current = await this.repository.find(ofMine, tx);
      if (!current) throw notFound(documentNotFound);
      throw conflictError(documentConflicts.revoked);
    });
    return this.doctorDocument(id, actor.actorId);
  }

  doctorPdf(id: string, actor: Actor, locale: Locale) {
    return this.pdf(and(withId(id), ofDoctor(actor.actorId)), actor, locale, false);
  }

  patientPdf(id: string, actor: Actor, locale: Locale) {
    return this.pdf(and(withId(id), ofPatient(actor.actorId)), actor, locale, true);
  }

  async verify(code: string): Promise<DocumentVerification> {
    const document = await this.repository.verification(code);
    if (!document) throw notFound(documentNotFound);
    const { kind, issuedAt, revokedAt, doctor, patientCpf, facts, record } = document;
    return {
      status: revokedAt ? 'revoked' : 'valid',
      kind,
      issuedOn: civilDateIn(CLINIC_TIME_ZONE, issuedAt),
      doctor,
      patientCpf: maskedCpfOrNull(patientCpf),
      signature: this.verifier.check(record, facts),
    };
  }

  private async doctorDocument(id: string, doctorId: string): Promise<ClinicalDocument> {
    const found = await this.repository.find(and(withId(id), ofDoctor(doctorId)));
    if (!found) throw notFound(documentNotFound);
    const [document = found.document] = await localizeDocuments(this.freeText, [found.document]);
    return document;
  }

  private async localizedPage(page: Page<ClinicalDocument>): Promise<Page<ClinicalDocument>> {
    return { ...page, items: await localizeDocuments(this.freeText, page.items) };
  }

  private async pdf(where: SQL | undefined, actor: Actor, locale: Locale, delivery: boolean) {
    const printable = await this.repository.printable(where, actor, locale);
    if (!printable) throw notFound(documentNotFound);
    const signature = this.verifier.check(printable.record, printable.facts);
    const [document = printable.document] = await localizeDocuments(this.freeText, [printable.document], {
      names: [printable.patientName],
      locale,
    });
    if (delivery && deliveredOnSignature(printable.facts.kind, printable.facts.payload) && signature.intact !== true) {
      throw conflictError(documentConflicts.signaturePending);
    }
    return {
      fileName: documentFileName(document, locale),
      pdf: await renderDocumentPdf({ ...printable, document }, signature, locale, this.appUrl),
    };
  }
}
