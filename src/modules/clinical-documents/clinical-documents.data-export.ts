import type { PrescriptionPayload } from '../../database/schema/clinical-documents.js';
import type { DataExportSection } from '../../lib/data-export.js';
import { signatureSummaryOf } from '../document-signing/document-signing.verifier.js';
import { withheldContent, withheldUntilSigned } from './clinical-documents.release.js';
import { exportQuery, ofPatient } from './clinical-documents.repository.js';

export const clinicalDocumentsDataExport: DataExportSection = {
  key: 'clinicalDocuments',
  collect: async (tx, { userId }) =>
    (await exportQuery(tx, ofPatient(userId))).map(({ record, payload, ...row }) => ({
      ...row,
      payload: withheldUntilSigned(row.kind, payload, signatureSummaryOf(record).status)
        ? withheldContent(payload as PrescriptionPayload)
        : payload,
    })),
};
