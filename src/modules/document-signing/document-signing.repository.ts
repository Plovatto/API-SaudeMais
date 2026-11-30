import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../../database/pg-client.js';
import { bookings } from '../../database/schema/bookings.js';
import { clinicalDocuments } from '../../database/schema/clinical-documents.js';
import { documentSignatures, type SignerSnapshot } from '../../database/schema/document-signatures.js';
import type { DigestSource } from './document-signing.crypto.js';
import { MAX_SIGNATURE_REQUESTS, type SignatureRequests } from './document-signing.model.js';

export const signatureColumns = {
  digest: documentSignatures.digest,
  signer: documentSignatures.signer,
  requestedAt: documentSignatures.requestedAt,
  cancelledAt: documentSignatures.cancelledAt,
  signature: documentSignatures.signature,
  certificate: documentSignatures.certificate,
  certificateSerial: documentSignatures.certificateSerial,
  certificateSubject: documentSignatures.certificateSubject,
  certificateIssuer: documentSignatures.certificateIssuer,
  signedAt: documentSignatures.signedAt,
};

export interface SignatureRecord {
  digest: string;
  signer: SignerSnapshot;
  requestedAt: Date;
  cancelledAt: Date | null;
  signature: string | null;
  certificate: string | null;
  certificateSerial: string | null;
  certificateSubject: string | null;
  certificateIssuer: string | null;
  signedAt: Date | null;
}

export const digestSourceColumns = {
  id: clinicalDocuments.id,
  verificationCode: clinicalDocuments.verificationCode,
  kind: clinicalDocuments.kind,
  bookingId: clinicalDocuments.bookingId,
  doctorId: clinicalDocuments.doctorId,
  patientId: clinicalDocuments.patientId,
  issuedAt: clinicalDocuments.issuedAt,
  payload: clinicalDocuments.payload,
};

export type DocumentFacts = Omit<DigestSource, 'signer'>;

export interface SignatureRequest {
  documentId: string;
  digest: string;
  signer: SignerSnapshot;
  requestedAt: Date;
}

export interface SignatureValues {
  clientId: string;
  signature: string;
  certificate: string;
  certificateSerial: string;
  certificateSubject: string;
  certificateIssuer: string;
  signedAt: Date;
  receivedAt: Date;
}

export async function requestSignature(tx: Transaction, request: SignatureRequest): Promise<void> {
  await tx.insert(documentSignatures).values(request);
}

export async function cancelPendingSignature(tx: Transaction, documentId: string, now: Date): Promise<void> {
  await tx
    .update(documentSignatures)
    .set({ cancelledAt: now })
    .where(
      and(
        eq(documentSignatures.documentId, documentId),
        isNull(documentSignatures.signature),
        isNull(documentSignatures.cancelledAt),
      ),
    );
}

export class DocumentSigningRepository {
  constructor(private readonly db: Database) {}

  transaction<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.db.transaction(work);
  }

  async pending(limit = MAX_SIGNATURE_REQUESTS, after?: string): Promise<SignatureRequests> {
    const cursor = after
      ? sql`(${documentSignatures.requestedAt}, ${documentSignatures.documentId}) > (select requested_at, document_id from document_signatures where document_id = ${after})`
      : undefined;
    const rows = await this.db
      .select({
        documentId: documentSignatures.documentId,
        kind: clinicalDocuments.kind,
        digest: documentSignatures.digest,
        requestedAt: documentSignatures.requestedAt,
        signer: documentSignatures.signer,
      })
      .from(documentSignatures)
      .innerJoin(clinicalDocuments, eq(clinicalDocuments.id, documentSignatures.documentId))
      .where(and(isNull(documentSignatures.signature), isNull(documentSignatures.cancelledAt), cursor))
      .orderBy(asc(documentSignatures.requestedAt), asc(documentSignatures.documentId))
      .limit(limit);
    return rows.map(({ kind, requestedAt, ...row }) => ({
      ...row,
      kind: kind === 'prescription' ? 'prescription' : 'certificate',
      digestAlgorithm: 'SHA-256',
      requestedAt: requestedAt.toISOString(),
    }));
  }

  async lockForSigning(tx: Transaction, documentId: string) {
    const [document] = await tx
      .select({ facts: digestSourceColumns, revokedAt: clinicalDocuments.revokedAt, startsAt: bookings.startsAt })
      .from(clinicalDocuments)
      .innerJoin(bookings, eq(bookings.id, clinicalDocuments.bookingId))
      .where(eq(clinicalDocuments.id, documentId))
      .for('share', { of: clinicalDocuments });
    if (!document) return undefined;
    const [record] = await tx
      .select(signatureColumns)
      .from(documentSignatures)
      .where(eq(documentSignatures.documentId, documentId))
      .for('update');
    return record && { document, record };
  }

  async sign(tx: Transaction, documentId: string, values: SignatureValues): Promise<boolean> {
    const signed = await tx
      .update(documentSignatures)
      .set(values)
      .where(
        and(
          eq(documentSignatures.documentId, documentId),
          isNull(documentSignatures.signature),
          isNull(documentSignatures.cancelledAt),
        ),
      )
      .returning({ documentId: documentSignatures.documentId });
    return signed.length > 0;
  }
}
