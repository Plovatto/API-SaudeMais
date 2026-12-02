import { and, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { Database } from '../../database/pg-client.js';
import { announcements } from '../../database/schema/announcements.js';
import { bookings } from '../../database/schema/bookings.js';
import { examTypes, specialties, units } from '../../database/schema/catalog.js';
import { allergies, medications } from '../../database/schema/clinical-lists.js';
import {
  contentTranslations,
  MAX_MACHINE_TEXT,
  type ContentEntity,
  type TranslatableEntity,
  type TranslationOrigin,
} from '../../database/schema/content-translations.js';
import { doctorTimeOff } from '../../database/schema/doctor-schedule.js';
import { examResults, examResultVersions } from '../../database/schema/exam-results.js';
import { icdCodes } from '../../database/schema/icd-codes.js';
import { unitClosures } from '../../database/schema/unit-closures.js';
import { visitRatings } from '../../database/schema/visit-ratings.js';
import {
  clinicalNoteAddenda,
  clinicalNoteVersions,
  examRequests,
  followUpRecommendations,
  MAX_CLINICAL_TRANSLATION,
} from '../../database/schema/visit-records.js';
import type { Locale } from '../../lib/locale.js';
import { builtInGlossary, type Glossary } from '../../translation/index.js';
import { contentHash } from './content-translations.texts.js';

export type FreeTextEntity = ContentEntity;

interface MachineSource {
  table: PgTable;
  id: AnyPgColumn;
  bound(field: string, text: string): SQL | undefined;
  maxText?: number;
}

export interface StoredText {
  entityType: string;
  entityId: string;
  field: string;
  text: string;
  origin: TranslationOrigin;
  sourceHash: string;
  glossaryHash: string | null;
}

export interface MachineTranslation {
  entity: FreeTextEntity;
  id: string;
  field: string;
  locale: Locale;
  source: string;
  sourceLocale: Locale;
  text: string;
  glossaryHash: string;
}

const ct = contentTranslations;

export const itemField = (name: string) => `item:${contentHash(name)}`;

function columnSource(
  table: PgTable,
  id: AnyPgColumn,
  columns: Record<string, AnyPgColumn>,
  maxText = MAX_MACHINE_TEXT,
): MachineSource {
  return {
    table,
    id,
    maxText,
    bound: (field, text) => {
      const column = columns[field];
      return column ? sql`${column}::text = ${text}` : undefined;
    },
  };
}

export interface TranslatableSource {
  table: PgTable;
  id: AnyPgColumn;
  sourceLocale: AnyPgColumn;
  columns: Record<string, AnyPgColumn>;
}

export const translatableSources: Record<TranslatableEntity, TranslatableSource> = {
  specialty: {
    table: specialties,
    id: specialties.id,
    sourceLocale: specialties.sourceLocale,
    columns: { name: specialties.name },
  },
  unit: { table: units, id: units.id, sourceLocale: units.sourceLocale, columns: { name: units.name } },
  exam_type: {
    table: examTypes,
    id: examTypes.id,
    sourceLocale: examTypes.sourceLocale,
    columns: { name: examTypes.name, preparation_notes: examTypes.preparationNotes },
  },
  announcement: {
    table: announcements,
    id: announcements.id,
    sourceLocale: announcements.sourceLocale,
    columns: { title: announcements.title, body: announcements.body },
  },
};

function translatableSource(entity: TranslatableEntity): MachineSource {
  const { table, id, columns } = translatableSources[entity];
  return columnSource(table, id, columns);
}

const machineSources: Record<FreeTextEntity, MachineSource> = {
  booking: columnSource(bookings, bookings.id, { notes: bookings.notes, cancel_reason: bookings.cancelReason }),
  doctor_time_off: columnSource(doctorTimeOff, doctorTimeOff.id, { reason: doctorTimeOff.reason }),
  specialty: translatableSource('specialty'),
  unit: translatableSource('unit'),
  exam_type: translatableSource('exam_type'),
  announcement: translatableSource('announcement'),
  unit_closure: columnSource(unitClosures, unitClosures.id, { reason: unitClosures.reason }),
  clinical_note_version: columnSource(
    clinicalNoteVersions,
    clinicalNoteVersions.id,
    {
      chief_complaint: clinicalNoteVersions.chiefComplaint,
      findings: clinicalNoteVersions.findings,
      plan: clinicalNoteVersions.plan,
      patient_instructions: clinicalNoteVersions.patientInstructions,
      assessment: clinicalNoteVersions.assessment,
    },
    MAX_CLINICAL_TRANSLATION,
  ),
  clinical_note_addendum: columnSource(
    clinicalNoteAddenda,
    clinicalNoteAddenda.id,
    { text: clinicalNoteAddenda.text },
    MAX_CLINICAL_TRANSLATION,
  ),
  exam_request: columnSource(examRequests, examRequests.id, { note: examRequests.note }),
  follow_up: columnSource(followUpRecommendations, followUpRecommendations.bookingId, {
    note: followUpRecommendations.note,
  }),
  exam_result: {
    table: examResults,
    id: examResults.id,
    bound: (field, text) =>
      field === itemField(text)
        ? sql`exists (select 1 from ${examResultVersions} cross join lateral jsonb_array_elements(coalesce(${examResultVersions.payload} -> 'items', '[]'::jsonb)) as item where ${examResultVersions.resultId} = ${examResults.id} and item ->> 'name' = ${text})`
        : undefined,
  },
  visit_rating: columnSource(visitRatings, visitRatings.bookingId, { comment: visitRatings.comment }),
  allergy: columnSource(allergies, allergies.id, { substance: allergies.substance, reaction: allergies.reaction }),
  medication: columnSource(medications, medications.id, { instructions: medications.instructions }),
  icd_code: columnSource(icdCodes, icdCodes.id, { name: icdCodes.name }),
};

export function sameSource(row: StoredText | undefined, text: string): row is StoredText {
  return row !== undefined && (row.origin === 'human' || row.sourceHash === contentHash(text));
}

export function isCurrent(row: StoredText | undefined, text: string, glossary: Glossary): row is StoredText {
  if (!sameSource(row, text)) return false;
  return row.origin === 'human' || (row.glossaryHash ?? builtInGlossary.digestFor(text)) === glossary.digestFor(text);
}

export const storedKey = (entity: string, id: string, field: string) => `${entity}\u0000${id}\u0000${field}`;

export async function storedTexts(
  db: Pick<Database, 'select'>,
  keys: readonly { entity: FreeTextEntity; id: string }[],
  locale: Locale,
): Promise<StoredText[]> {
  const ids = new Map<FreeTextEntity, Set<string>>();
  for (const { entity, id } of keys) ids.set(entity, (ids.get(entity) ?? new Set()).add(id));
  if (ids.size === 0) return [];
  return db
    .select({
      entityType: ct.entityType,
      entityId: ct.entityId,
      field: ct.field,
      text: ct.text,
      origin: ct.origin,
      sourceHash: ct.sourceHash,
      glossaryHash: ct.glossaryHash,
    })
    .from(ct)
    .where(
      and(
        eq(ct.locale, locale),
        or(...[...ids].map(([entity, set]) => and(eq(ct.entityType, entity), inArray(ct.entityId, [...set])))),
      ),
    );
}

export async function saveMachineTranslation(
  db: Pick<Database, 'execute'>,
  translation: MachineTranslation,
): Promise<boolean> {
  const { entity, id, field, locale, source, sourceLocale, text, glossaryHash } = translation;
  const origin = machineSources[entity];
  const bound = origin.bound(field, source);
  if (!bound || text.length > (origin.maxText ?? MAX_MACHINE_TEXT)) return false;
  const { rows } = (await db.execute<{ saved: number }>(sql`
    insert into ${ct} (entity_type, entity_id, field, locale, text, origin, source_locale, source_hash, glossary_hash)
    select ${entity}, ${origin.id}, ${field}, ${locale}, ${text}, 'machine', ${sourceLocale}, ${contentHash(source)}, ${glossaryHash}
      from ${origin.table}
     where ${origin.id} = ${id} and ${bound}
       for share of ${origin.table}
    on conflict (entity_type, entity_id, field, locale) do update
       set text = excluded.text, source_locale = excluded.source_locale, source_hash = excluded.source_hash,
           glossary_hash = excluded.glossary_hash
     where ${ct}.origin = 'machine'
       and (${ct}.source_hash is distinct from excluded.source_hash or ${ct}.glossary_hash is distinct from excluded.glossary_hash)
    returning 1 as saved`)) as { rows: { saved: number }[] };
  return rows.length > 0;
}
