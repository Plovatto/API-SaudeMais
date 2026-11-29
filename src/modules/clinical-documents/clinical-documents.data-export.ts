import type { DataExportSection } from '../../lib/data-export.js';
import { ofPatient, plainQuery } from './clinical-documents.repository.js';

export const clinicalDocumentsDataExport: DataExportSection = {
  key: 'clinicalDocuments',
  collect: (tx, { userId }) => plainQuery(tx, ofPatient(userId)),
};
