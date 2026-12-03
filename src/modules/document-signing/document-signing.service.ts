import { runAfterCommit, type AfterCommit, type Transaction } from '../../database/pg-client.js';
import type { PrescriptionPayload } from '../../database/schema/clinical-documents.js';
import { AppError, conflictError, notFound, unprocessableField } from '../../lib/app-error.js';
import { recordAudit } from '../../lib/audit.js';
import type { Clock } from '../../lib/clock.js';
import { withConstraintConflicts } from '../../lib/constraint-conflicts.js';
import { retryOnDeadlock } from '../../lib/pg-errors.js';
import { MINUTE } from '../../lib/time.js';
import type { MedicationRecorder } from '../clinical-lists/clinical-lists.service.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import {
  certificateIssuer,
  documentDigest,
  isWithinValidity,
  matchesSigner,
  readCertificate,
  verifiesDigest,
} from './document-signing.crypto.js';
import { requestNotFound, signatureConflicts, signatureRules, signingNotConfigured } from './document-signing.messages.js';
import type {
  SignatureInput,
  SignatureReceipt,
  SignatureRequests,
  SignatureRequestsQuery,
} from './document-signing.model.js';
import type { DocumentSigningRepository } from './document-signing.repository.js';
import type { SignatureVerifier } from './document-signing.verifier.js';

export const SIGNING_SKEW = 5 * MINUTE;

interface Provider {
  clientId: string;
  ip: string | null;
}

interface Settlement {
  receipt: SignatureReceipt;
  afterCommit?: AfterCommit;
}

export const deliveredOnSignature = (kind: string, payload: unknown) =>
  kind === 'prescription' && (payload as PrescriptionPayload).type === 'special_control';

export const prescribedItems = (kind: string, payload: unknown) =>
  kind === 'prescription' ? (payload as PrescriptionPayload).items : [];

export class DocumentSigningService {
  constructor(
    private readonly repository: DocumentSigningRepository,
    private readonly verifier: SignatureVerifier,
    private readonly notifications: NotificationsService,
    private readonly clock: Clock,
    private readonly medications: MedicationRecorder,
  ) {}

  requests({ limit, after }: SignatureRequestsQuery): Promise<SignatureRequests> {
    return this.repository.pending(limit, after);
  }

  async submit(input: SignatureInput, provider: Provider): Promise<SignatureReceipt> {
    if (!this.verifier.configured) throw new AppError(503, 'SIGNING_NOT_CONFIGURED', signingNotConfigured);
    const { receipt, afterCommit } = await withConstraintConflicts(
      () => retryOnDeadlock(() => this.repository.transaction((tx) => this.settle(tx, input, provider))),
      signatureConflicts,
    );
    runAfterCommit(afterCommit);
    return receipt;
  }

  private async settle(
    tx: Transaction,
    { documentId, signature, certificate: encoded, signedAt }: SignatureInput,
    { clientId, ip }: Provider,
  ): Promise<Settlement> {
    const now = this.clock.now();
    const locked = await this.repository.lockForSigning(tx, documentId);
    if (!locked) throw notFound(requestNotFound);
    const { document, record } = locked;
    if (record.signature) {
      if (record.signature === signature && record.certificate === encoded) {
        return { receipt: { documentId, outcome: 'unchanged' } };
      }
      throw conflictError(signatureConflicts.signed);
    }
    if (record.cancelledAt || document.revokedAt) throw conflictError(signatureConflicts.cancelled);
    const certificate = readCertificate(encoded, this.verifier.trusted);
    if (!certificate || certificate.body.digest !== record.digest) throw unprocessableField(signatureRules.certificate);
    const signingTime = new Date(signedAt);
    if (
      !isWithinValidity(certificate.body, signingTime) ||
      signingTime.getTime() > now.getTime() + SIGNING_SKEW ||
      signingTime.getTime() < record.requestedAt.getTime() - SIGNING_SKEW
    ) {
      throw unprocessableField(signatureRules.signedAt);
    }
    if (!matchesSigner(certificate.body.subject, record.signer)) throw unprocessableField(signatureRules.signer);
    const { facts, startsAt } = document;
    if (documentDigest({ ...facts, signer: record.signer }) !== record.digest) {
      throw conflictError(signatureConflicts.altered);
    }
    if (!verifiesDigest(certificate, record.digest, signature)) throw unprocessableField(signatureRules.signature);
    const signed = await this.repository.sign(tx, documentId, {
      clientId,
      signature,
      certificate: encoded,
      certificateSerial: certificate.body.serial,
      certificateSubject: certificate.subjectLine,
      certificateIssuer: certificateIssuer(certificate.body),
      signedAt: signingTime,
      receivedAt: now,
    });
    if (!signed) throw conflictError(signatureConflicts.cancelled);
    await recordAudit(tx, {
      actorType: 'integration',
      actorId: clientId,
      action: 'clinical_document.signed',
      entityType: 'clinical_document',
      entityId: documentId,
      metadata: { bookingId: facts.bookingId, kind: facts.kind, serial: certificate.body.serial },
      ip,
    });
    const delivered = deliveredOnSignature(facts.kind, facts.payload);
    if (delivered) {
      await this.medications.addFromPrescription(
        tx,
        { actorId: facts.doctorId, ip: null },
        { documentId, patientId: facts.patientId, now, items: prescribedItems(facts.kind, facts.payload) },
      );
    }
    const afterCommit = delivered
      ? await this.notifications.notify(tx, [
          {
            userId: facts.patientId,
            audienceRole: 'patient',
            type: 'document_issued',
            bookingId: facts.bookingId,
            params: { kind: facts.kind, startsAt: startsAt.toISOString() },
          },
        ])
      : undefined;
    return { receipt: { documentId, outcome: 'signed' }, ...(afterCommit ? { afterCommit } : {}) };
  }
}
