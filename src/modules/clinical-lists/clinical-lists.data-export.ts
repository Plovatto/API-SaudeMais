import { asc, eq, sql } from 'drizzle-orm';
import { allergies, allergyStatements, medications, problems } from '../../database/schema/clinical-lists.js';
import { icdCodes } from '../../database/schema/icd-codes.js';
import type { DataExportSection } from '../../lib/data-export.js';

const reported = (table: typeof allergies | typeof medications) => ({
  source: table.source,
  confirmedAt: table.confirmedAt,
  enteredInErrorAt: table.removedAt,
  createdAt: table.createdAt,
  updatedAt: table.updatedAt,
});

export const clinicalListsDataExport: DataExportSection = {
  key: 'clinicalLists',
  collect: async (tx, { userId }) => ({
    allergyStatement: (
      await tx
        .select({ status: allergyStatements.status, source: allergyStatements.source, updatedAt: allergyStatements.updatedAt })
        .from(allergyStatements)
        .where(eq(allergyStatements.patientId, userId))
    )[0] ?? null,
    allergies: await tx
      .select({
        substance: sql<string>`${allergies.substance}::text`,
        category: allergies.category,
        severity: allergies.severity,
        reaction: allergies.reaction,
        ...reported(allergies),
      })
      .from(allergies)
      .where(eq(allergies.patientId, userId))
      .orderBy(asc(allergies.createdAt), asc(allergies.id)),
    problems: await tx
      .select({
        codeSystem: icdCodes.codeSystem,
        code: icdCodes.code,
        name: icdCodes.name,
        clinicalStatus: problems.clinicalStatus,
        verification: problems.verification,
        onsetOn: problems.onsetOn,
        resolvedOn: problems.resolvedOn,
        enteredInErrorAt: problems.removedAt,
        createdAt: problems.createdAt,
        updatedAt: problems.updatedAt,
      })
      .from(problems)
      .innerJoin(icdCodes, eq(icdCodes.id, problems.icdCodeId))
      .where(eq(problems.patientId, userId))
      .orderBy(asc(problems.createdAt), asc(problems.id)),
    medications: await tx
      .select({
        name: medications.name,
        dose: medications.dose,
        instructions: medications.instructions,
        startedOn: medications.startedOn,
        status: medications.status,
        stoppedOn: medications.stoppedOn,
        endsOn: medications.endsOn,
        ...reported(medications),
      })
      .from(medications)
      .where(eq(medications.patientId, userId))
      .orderBy(asc(medications.createdAt), asc(medications.id)),
  }),
};
