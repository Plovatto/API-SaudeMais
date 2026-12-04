import { and, desc, eq, isNull, type SQL } from 'drizzle-orm';
import { alias, type SelectedFields } from 'drizzle-orm/pg-core';
import { readSnapshot, type Database, type Transaction } from '../../database/pg-client.js';
import { bookings, type BookingStatus } from '../../database/schema/bookings.js';
import { specialties, units } from '../../database/schema/catalog.js';
import {
  clinicalDocuments,
  DOCUMENT_CODE_PREFIX,
  type ClinicalDocumentKind,
  type ClinicalDocumentPayload,
} from '../../database/schema/clinical-documents.js';
import { doctorProfiles, doctorSpecialties } from '../../database/schema/doctor-profiles.js';
import { documentSignatures, type SignerSnapshot } from '../../database/schema/document-signatures.js';
import { users } from '../../database/schema/users.js';
import { recordAudit, type Actor } from '../../lib/audit.js';
import type { Locale } from '../../lib/locale.js';
import { pageOf, type Page, type Pagination } from '../../lib/pagination.js';
import { LONG_CODE_LENGTH, newPublicCode } from '../../lib/public-code.js';
import { placeColumns } from '../bookings/bookings.repository.js';
import {
  cancelPendingSignature,
  digestSourceColumns,
  signatureColumns,
  type DocumentFacts,
  type SignatureRecord,
} from '../document-signing/document-signing.repository.js';
import { signatureSummaryOf } from '../document-signing/document-signing.verifier.js';
import type { ClinicalDocument } from './clinical-documents.model.js';
import { validUntilOf } from './clinical-documents.validity.js';

const CODE_ATTEMPTS = 5;

const doctorUsers = alias(users, 'doctor_users');

export interface IssuableAppointment {
  patientId: string;
  status: BookingStatus;
  startsAt: Date;
  endsAt: Date;
}

export interface NewDocument {
  bookingId: string;
  doctorId: string;
  patientId: string;
  kind: ClinicalDocumentKind;
  payload: ClinicalDocumentPayload;
  locale: Locale;
  issuedAt: Date;
}

export interface SignedFacts {
  facts: DocumentFacts;
  record: SignatureRecord | null;
}

export interface PrintableDocument extends SignedFacts {
  document: ClinicalDocument;
  patientName: string;
  patientCpf: string | null;
  specialty: string;
  rqe: string | null;
  unit: { name: string; address: string };
}

const documentColumns = {
  id: clinicalDocuments.id,
  bookingId: clinicalDocuments.bookingId,
  kind: clinicalDocuments.kind,
  payload: clinicalDocuments.payload,
  verificationCode: clinicalDocuments.verificationCode,
  locale: clinicalDocuments.locale,
  issuedAt: clinicalDocuments.issuedAt,
  revokedAt: clinicalDocuments.revokedAt,
  revokeReason: clinicalDocuments.revokeReason,
  appointmentStartsAt: bookings.startsAt,
  doctor: {
    fullName: doctorUsers.fullName,
    council: doctorProfiles.council,
    registryNumber: doctorProfiles.registryNumber,
    registryUf: doctorProfiles.registryUf,
  },
};

function documentsQuery<T extends SelectedFields>(db: Pick<Database, 'select'>, extra: T, where: SQL | undefined) {
  return db
    .select({ ...documentColumns, ...extra })
    .from(clinicalDocuments)
    .innerJoin(bookings, eq(bookings.id, clinicalDocuments.bookingId))
    .leftJoin(documentSignatures, eq(documentSignatures.documentId, clinicalDocuments.id))
    .innerJoin(doctorUsers, eq(doctorUsers.id, clinicalDocuments.doctorId))
    .innerJoin(doctorProfiles, eq(doctorProfiles.userId, clinicalDocuments.doctorId))
    .where(where)
    .orderBy(desc(clinicalDocuments.issuedAt), desc(clinicalDocuments.id))
    .$dynamic();
}

const signedColumns = { facts: digestSourceColumns, record: signatureColumns };

export const plainQuery = (db: Pick<Database, 'select'>, where: SQL | undefined) => documentsQuery(db, {}, where);

export const exportQuery = (db: Pick<Database, 'select'>, where: SQL | undefined) =>
  documentsQuery(db, { record: signatureColumns }, where);

const signedQuery = (db: Pick<Database, 'select'>, where: SQL | undefined) => documentsQuery(db, signedColumns, where);

type DocumentRow = Awaited<ReturnType<typeof plainQuery>>[number];

const viewOf = (
  { payload, issuedAt, revokedAt, appointmentStartsAt, ...row }: DocumentRow,
  record: SignatureRecord | null,
): ClinicalDocument =>
  ({
    ...row,
    content: payload,
    ...(row.kind === 'prescription' ? { validUntil: validUntilOf(payload, issuedAt) } : {}),
    issuedAt: issuedAt.toISOString(),
    revokedAt: revokedAt?.toISOString() ?? null,
    appointmentStartsAt: appointmentStartsAt.toISOString(),
    signature: signatureSummaryOf(record),
  }) as ClinicalDocument;

type SignedRow = Awaited<ReturnType<typeof signedQuery>>[number];

const signedViewOf = ({ facts, record, ...row }: SignedRow) => ({ document: viewOf(row, record), facts, record });

export const ofDoctor = (doctorId: string) => eq(clinicalDocuments.doctorId, doctorId);
export const ofPatient = (patientId: string) => eq(clinicalDocuments.patientId, patientId);
export const ofBooking = (bookingId: string) => eq(clinicalDocuments.bookingId, bookingId);
export const withId = (id: string) => eq(clinicalDocuments.id, id);

export class ClinicalDocumentsRepository {
  constructor(private readonly db: Database) {}

  transaction<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.db.transaction(work);
  }

  async appointment(bookingId: string, doctorId: string, tx?: Transaction): Promise<IssuableAppointment | undefined> {
    const query = (tx ?? this.db)
      .select({
        patientId: bookings.patientId,
        status: bookings.status,
        startsAt: bookings.startsAt,
        endsAt: bookings.endsAt,
      })
      .from(bookings)
      .where(and(eq(bookings.id, bookingId), eq(bookings.kind, 'appointment'), eq(bookings.doctorId, doctorId)))
      .$dynamic();
    const [row] = await (tx ? query.for('no key update') : query);
    return row;
  }

  countFor(tx: Transaction, bookingId: string): Promise<number> {
    return tx.$count(clinicalDocuments, ofBooking(bookingId));
  }

  async insert(tx: Transaction, document: NewDocument, actor: Actor, attempt = 1): Promise<DocumentFacts> {
    const [row] = await tx
      .insert(clinicalDocuments)
      .values({ ...document, verificationCode: newPublicCode(DOCUMENT_CODE_PREFIX, LONG_CODE_LENGTH) })
      .onConflictDoNothing({ target: clinicalDocuments.verificationCode })
      .returning(digestSourceColumns);
    if (!row && attempt >= CODE_ATTEMPTS) throw new Error(`No free verification code after ${CODE_ATTEMPTS} attempts`);
    if (!row) return this.insert(tx, document, actor, attempt + 1);
    await recordAudit(tx, {
      ...actor,
      action: 'clinical_document.issued',
      entityType: 'clinical_document',
      entityId: row.id,
      metadata: { bookingId: document.bookingId, kind: document.kind },
    });
    return row;
  }

  async signer(tx: Transaction, doctorId: string): Promise<SignerSnapshot> {
    const [row] = await tx
      .select(documentColumns.doctor)
      .from(doctorProfiles)
      .innerJoin(doctorUsers, eq(doctorUsers.id, doctorProfiles.userId))
      .where(eq(doctorProfiles.userId, doctorId));
    if (!row) throw new Error('The issuing doctor has no profile');
    return row;
  }

  async find(where: SQL | undefined, db: Pick<Database, 'select'> = this.db) {
    const [row] = await signedQuery(db, where);
    return row && signedViewOf(row);
  }

  async page(where: SQL | undefined, pagination: Pagination): Promise<Page<ClinicalDocument>> {
    return this.db.transaction(async (tx) => {
      const page = await pageOf(signedQuery(tx, where), pagination, () => tx.$count(clinicalDocuments, where));
      return { ...page, items: page.items.map((row) => signedViewOf(row).document) };
    }, readSnapshot);
  }

  async revoke(tx: Transaction, where: SQL | undefined, reason: string, now: Date, actor: Actor): Promise<number> {
    const revoked = await tx
      .update(clinicalDocuments)
      .set({ revokedAt: now, revokeReason: reason })
      .where(and(where, isNull(clinicalDocuments.revokedAt)))
      .returning({ id: clinicalDocuments.id, bookingId: clinicalDocuments.bookingId });
    for (const { id, bookingId } of revoked) {
      await cancelPendingSignature(tx, id, now);
      await recordAudit(tx, {
        ...actor,
        action: 'clinical_document.revoked',
        entityType: 'clinical_document',
        entityId: id,
        metadata: { bookingId },
      });
    }
    return revoked.length;
  }

  printable(where: SQL | undefined, actor: Actor, locale: Locale): Promise<PrintableDocument | undefined> {
    return this.db.transaction(async (tx) => {
      const { specialty, unit } = placeColumns(locale);
      const [row] = await documentsQuery(
        tx,
        {
          ...signedColumns,
          patientName: users.fullName,
          patientCpf: users.cpf,
          specialty: specialty.name,
          rqe: doctorSpecialties.rqe,
          unit: { name: unit.name, address: unit.address },
        },
        where,
      )
        .innerJoin(users, eq(users.id, clinicalDocuments.patientId))
        .innerJoin(specialties, eq(specialties.id, bookings.specialtyId))
        .leftJoin(
          doctorSpecialties,
          and(
            eq(doctorSpecialties.doctorId, clinicalDocuments.doctorId),
            eq(doctorSpecialties.specialtyId, bookings.specialtyId),
          ),
        )
        .innerJoin(units, eq(units.id, bookings.unitId));
      if (!row) return undefined;
      const { patientName, patientCpf, specialty: specialtyName, rqe, unit: place, ...signed } = row;
      const { document, facts, record } = signedViewOf(signed);
      await recordAudit(tx, {
        ...actor,
        action: 'clinical_document.read',
        entityType: 'clinical_document',
        entityId: document.id,
        metadata: { bookingId: document.bookingId, kind: document.kind },
      });
      return { document, facts, record, patientName, patientCpf, specialty: specialtyName, rqe, unit: place };
    });
  }

  async verification(code: string) {
    const [row] = await this.db
      .select({
        kind: clinicalDocuments.kind,
        issuedAt: clinicalDocuments.issuedAt,
        revokedAt: clinicalDocuments.revokedAt,
        doctor: documentColumns.doctor,
        patientCpf: users.cpf,
        ...signedColumns,
      })
      .from(clinicalDocuments)
      .innerJoin(users, eq(users.id, clinicalDocuments.patientId))
      .leftJoin(documentSignatures, eq(documentSignatures.documentId, clinicalDocuments.id))
      .innerJoin(doctorUsers, eq(doctorUsers.id, clinicalDocuments.doctorId))
      .innerJoin(doctorProfiles, eq(doctorProfiles.userId, clinicalDocuments.doctorId))
      .where(eq(clinicalDocuments.verificationCode, code));
    return row;
  }
}
