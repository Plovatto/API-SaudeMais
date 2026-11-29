import { asc, desc, eq } from 'drizzle-orm';
import { bookings } from '../../database/schema/bookings.js';
import { examTypes } from '../../database/schema/catalog.js';
import { examResults, examResultVersions } from '../../database/schema/exam-results.js';
import type { DataExportSection } from '../../lib/data-export.js';
import { catalogName } from '../catalog/catalog.names.js';

export const examResultsDataExport: DataExportSection = {
  key: 'examResults',
  collect: (tx, { userId, locale }) =>
    tx
      .selectDistinctOn([examResults.id], {
        bookingId: bookings.id,
        publicCode: bookings.publicCode,
        examType: catalogName('exam_type', locale),
        startsAt: bookings.startsAt,
        version: examResultVersions.version,
        status: examResultVersions.status,
        issuedAt: examResultVersions.issuedAt,
        receivedAt: examResultVersions.receivedAt,
        payload: examResultVersions.payload,
      })
      .from(examResults)
      .innerJoin(bookings, eq(bookings.id, examResults.bookingId))
      .innerJoin(examTypes, eq(examTypes.id, bookings.examTypeId))
      .innerJoin(examResultVersions, eq(examResultVersions.resultId, examResults.id))
      .where(eq(bookings.patientId, userId))
      .orderBy(asc(examResults.id), desc(examResultVersions.version)),
};
