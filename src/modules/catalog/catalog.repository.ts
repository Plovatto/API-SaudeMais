import { and, asc, eq, exists, gt, inArray, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { Database, Transaction } from '../../database/pg-client.js';
import type { AuditAction } from '../../database/schema/audit-logs.js';
import { bookings } from '../../database/schema/bookings.js';
import {
  MAX_ACTIVE_CATALOG_ITEMS,
  examTypes,
  settings,
  specialties,
  unitExamOffers,
  unitHours,
  units,
} from '../../database/schema/catalog.js';
import type { TranslatableField } from '../../database/schema/content-translations.js';
import { recordAudit, type Actor } from '../../lib/audit.js';
import type { Clock } from '../../lib/clock.js';
import type { Locale } from '../../lib/locale.js';
import { pageOf, type Page } from '../../lib/pagination.js';
import type {
  AdminExamType,
  AdminSpecialty,
  AdminUnit,
  CatalogPageQuery,
  CreateExamTypeInput,
  CreateSpecialtyInput,
  CreateUnitInput,
  ExamOffer,
  ExamType,
  Policy,
  PolicyInput,
  SaveOfferInput,
  Specialty,
  Unit,
  UpdateExamTypeInput,
  UpdateSpecialtyInput,
  UpdateUnitInput,
} from './catalog.model.js';
import { hasActiveFuture } from '../bookings/bookings.repository.js';
import {
  localizedOrder,
  localizedText,
  localizeRows,
  matchesTranslatedText,
  saveTranslations,
  withTranslationDetails,
} from '../content-translations/content-translations.repository.js';
import {
  fieldsOf,
  hasTexts,
  rejectUntranslatable,
  sourceTexts,
  splitTexts,
  textsByLocale,
  type LocaleTexts,
  type SourceTexts,
} from '../content-translations/content-translations.texts.js';
import { capacityInUse, inUse, type CatalogEntity, type Conflict } from './catalog.messages.js';

export type { Actor };
type ExamTypeStatus = 'missing' | 'inactive' | 'active';

export class CatalogLimitError extends Error {
  constructor(readonly entity: CatalogEntity) {
    super('Catalog limit reached');
    this.name = 'CatalogLimitError';
  }
}

export class InUseError extends Error {
  constructor(readonly conflict: Conflict = inUse) {
    super('Catalog entry is in use');
    this.name = 'InUseError';
  }
}

const specialtyColumns = {
  id: specialties.id,
  name: specialties.name,
  council: specialties.council,
  appointmentDurationMin: specialties.appointmentDurationMin,
  isActive: specialties.isActive,
  sourceLocale: specialties.sourceLocale,
};

const unitColumns = {
  id: units.id,
  name: units.name,
  address: units.address,
  phone: units.phone,
  isActive: units.isActive,
  sourceLocale: units.sourceLocale,
};

const examTypeColumns = {
  id: examTypes.id,
  code: examTypes.code,
  name: examTypes.name,
  kind: examTypes.kind,
  durationMin: examTypes.durationMin,
  preparationNotes: examTypes.preparationNotes,
  isActive: examTypes.isActive,
  sourceLocale: examTypes.sourceLocale,
};

const policyColumns = {
  appointmentLateWindowHours: settings.appointmentLateWindowHours,
  examLateWindowHours: settings.examLateWindowHours,
  maxReschedules: settings.maxReschedules,
  bookingHorizonDays: settings.bookingHorizonDays,
  minLeadMinutes: settings.minLeadMinutes,
  maxActiveBookings: settings.maxActiveBookings,
  maxActiveAppointments: settings.maxActiveAppointments,
  maxActiveExams: settings.maxActiveExams,
  reminderLeadHours: settings.reminderLeadHours,
  autoCompleteAfterHours: settings.autoCompleteAfterHours,
  notificationRetentionDays: settings.notificationRetentionDays,
  auditRetentionDays: settings.auditRetentionDays,
  updatedAt: settings.updatedAt,
};

const LIMIT_LOCK_NAMESPACE = 727_005;

interface Lockable {
  table: PgTable;
  id: AnyPgColumn;
  name: AnyPgColumn<{ data: string; notNull: true }>;
  booked: AnyPgColumn;
  isActive: AnyPgColumn;
  sourceLocale: AnyPgColumn;
  texts: Record<string, AnyPgColumn>;
  limitLock: number;
}

const lockable: Record<CatalogEntity, Lockable> = {
  specialty: {
    table: specialties,
    id: specialties.id,
    name: specialties.name,
    booked: bookings.specialtyId,
    isActive: specialties.isActive,
    sourceLocale: specialties.sourceLocale,
    texts: { name: specialties.name },
    limitLock: 1,
  },
  unit: {
    table: units,
    id: units.id,
    name: units.name,
    booked: bookings.unitId,
    isActive: units.isActive,
    sourceLocale: units.sourceLocale,
    texts: { name: units.name },
    limitLock: 2,
  },
  exam_type: {
    table: examTypes,
    id: examTypes.id,
    name: examTypes.name,
    booked: bookings.examTypeId,
    isActive: examTypes.isActive,
    sourceLocale: examTypes.sourceLocale,
    texts: { name: examTypes.name, preparationNotes: examTypes.preparationNotes },
    limitLock: 3,
  },
};

export type CurrentNameGuard = (
  currentName: string,
  changes: { name?: string | undefined; isActive?: boolean | undefined },
) => void;

const allowAny: CurrentNameGuard = () => undefined;

type UnitRow = Omit<Unit, 'hours'> & { sourceLocale: Locale };
type Translatable<Input> = Input & { translations?: LocaleTexts<string> | undefined };
type Changes<Input> = Omit<Input, 'translations'>;

const localizedName = (entity: CatalogEntity, locale: Locale) => {
  const { id, name, sourceLocale } = lockable[entity];
  return localizedOrder({ entity, field: 'name', id, source: name, sourceLocale }, locale);
};

const nameSearch = (db: Pick<Database, 'select'>, entity: CatalogEntity, search: string | undefined) => {
  const { id, name } = lockable[entity];
  return search ? matchesTranslatedText(db, { entity, field: 'name', id, source: name }, search) : undefined;
};
type HourRow = Unit['hours'][number];
type PolicyRow = Omit<Policy, 'updatedAt'> & { updatedAt: Date };

export class CatalogRepository {
  constructor(
    private readonly db: Database,
    private readonly clock: Clock,
    private readonly activeLimit: number = MAX_ACTIVE_CATALOG_ITEMS,
  ) {}

  async activeSpecialties(locale: Locale): Promise<Specialty[]> {
    const rows = await this.db
      .select(specialtyColumns)
      .from(specialties)
      .where(eq(specialties.isActive, true))
      .orderBy(localizedName('specialty', locale), asc(specialties.id));
    return localizeRows(this.db, 'specialty', rows, locale);
  }

  async activeExamTypes(locale: Locale): Promise<ExamType[]> {
    const rows = await this.db
      .select(examTypeColumns)
      .from(examTypes)
      .where(eq(examTypes.isActive, true))
      .orderBy(localizedName('exam_type', locale), asc(examTypes.id));
    return localizeRows(this.db, 'exam_type', rows, locale);
  }

  async activeUnits(examTypeId: string | undefined, locale: Locale): Promise<Unit[]> {
    const offersExam = examTypeId
      ? exists(
          this.db
            .select({ unitId: unitExamOffers.unitId })
            .from(unitExamOffers)
            .innerJoin(examTypes, eq(examTypes.id, unitExamOffers.examTypeId))
            .where(
              and(
                eq(unitExamOffers.unitId, units.id),
                eq(unitExamOffers.examTypeId, examTypeId),
                eq(unitExamOffers.isActive, true),
                eq(examTypes.isActive, true),
              ),
            ),
        )
      : undefined;
    const rows = await this.db
      .select(unitColumns)
      .from(units)
      .where(and(eq(units.isActive, true), offersExam))
      .orderBy(localizedName('unit', locale), asc(units.id));
    return localizeRows(this.db, 'unit', await this.withHours(rows), locale);
  }

  async specialtyPage({ search, ...pagination }: CatalogPageQuery, locale: Locale): Promise<Page<AdminSpecialty>> {
    const where = nameSearch(this.db, 'specialty', search);
    const query = this.db
      .select(specialtyColumns)
      .from(specialties)
      .where(where)
      .orderBy(localizedName('specialty', locale), asc(specialties.id))
      .$dynamic();
    const page = await pageOf(query, pagination, () => this.db.$count(specialties, where));
    return { ...page, items: await withTranslationDetails(this.db, 'specialty', page.items, locale) };
  }

  async unitPage({ search, ...pagination }: CatalogPageQuery, locale: Locale): Promise<Page<AdminUnit>> {
    const where = nameSearch(this.db, 'unit', search);
    const query = this.db
      .select(unitColumns)
      .from(units)
      .where(where)
      .orderBy(localizedName('unit', locale), asc(units.id))
      .$dynamic();
    const page = await pageOf(query, pagination, () => this.db.$count(units, where));
    return { ...page, items: await withTranslationDetails(this.db, 'unit', await this.withHours(page.items), locale) };
  }

  async examTypePage({ search, ...pagination }: CatalogPageQuery, locale: Locale): Promise<Page<AdminExamType>> {
    const where = nameSearch(this.db, 'exam_type', search);
    const query = this.db
      .select(examTypeColumns)
      .from(examTypes)
      .where(where)
      .orderBy(localizedName('exam_type', locale), asc(examTypes.id))
      .$dynamic();
    const page = await pageOf(query, pagination, () => this.db.$count(examTypes, where));
    return { ...page, items: await withTranslationDetails(this.db, 'exam_type', page.items, locale) };
  }

  createSpecialty({ translations, ...input }: CreateSpecialtyInput, actor: Actor, locale: Locale): Promise<AdminSpecialty> {
    return this.createAudited('specialty', actor, locale, translations, (tx) =>
      tx
        .insert(specialties)
        .values({ ...input, sourceLocale: locale })
        .returning(specialtyColumns),
    );
  }

  updateSpecialty(
    id: string,
    input: UpdateSpecialtyInput,
    actor: Actor,
    locale: Locale,
    guard = allowAny,
  ): Promise<AdminSpecialty | undefined> {
    return this.updateAudited(
      'specialty',
      id,
      input,
      actor,
      locale,
      (tx, changes) =>
        hasKeys(changes)
          ? tx.update(specialties).set(changes).where(eq(specialties.id, id)).returning(specialtyColumns)
          : tx.select(specialtyColumns).from(specialties).where(eq(specialties.id, id)),
      guard,
    );
  }

  createExamType({ translations, ...input }: CreateExamTypeInput, actor: Actor, locale: Locale): Promise<AdminExamType> {
    return this.createAudited('exam_type', actor, locale, translations, (tx) =>
      tx
        .insert(examTypes)
        .values({ ...input, sourceLocale: locale })
        .returning(examTypeColumns),
    );
  }

  updateExamType(
    id: string,
    input: UpdateExamTypeInput,
    actor: Actor,
    locale: Locale,
  ): Promise<AdminExamType | undefined> {
    return this.updateAudited('exam_type', id, input, actor, locale, (tx, changes) =>
      hasKeys(changes)
        ? tx.update(examTypes).set(changes).where(eq(examTypes.id, id)).returning(examTypeColumns)
        : tx.select(examTypeColumns).from(examTypes).where(eq(examTypes.id, id)),
    );
  }

  createUnit({ hours, translations, ...input }: CreateUnitInput, actor: Actor, locale: Locale): Promise<AdminUnit> {
    return this.createAudited('unit', actor, locale, translations, async (tx) => {
      const rows = await tx
        .insert(units)
        .values({ ...input, sourceLocale: locale })
        .returning(unitColumns);
      const created = rows[0];
      if (created) await replaceHours(tx, created.id, hours);
      return rows.map((row) => ({ ...row, hours: sortHours(hours) }));
    });
  }

  updateUnit(
    id: string,
    input: UpdateUnitInput,
    actor: Actor,
    locale: Locale,
    guard = allowAny,
  ): Promise<AdminUnit | undefined> {
    return this.updateAudited(
      'unit',
      id,
      input,
      actor,
      locale,
      async (tx, { hours, ...changes }) => {
        const [row] = hasKeys(changes)
          ? await tx.update(units).set(changes).where(eq(units.id, id)).returning(unitColumns)
          : await tx.select(unitColumns).from(units).where(eq(units.id, id));
        if (!row) return [];
        if (hours) await replaceHours(tx, id, hours);
        return this.withHours([row], tx);
      },
      guard,
    );
  }

  async unitExists(id: string): Promise<boolean> {
    return (await this.db.$count(units, eq(units.id, id))) > 0;
  }

  async examTypeStatus(id: string): Promise<ExamTypeStatus> {
    const [row] = await this.db.select({ isActive: examTypes.isActive }).from(examTypes).where(eq(examTypes.id, id));
    if (!row) return 'missing';
    return row.isActive ? 'active' : 'inactive';
  }

  offersOf(unitId: string, locale: Locale): Promise<ExamOffer[]> {
    const name = localizedText(
      { entity: 'exam_type', field: 'name', id: examTypes.id, source: examTypes.name, sourceLocale: examTypes.sourceLocale },
      locale,
    );
    return this.db
      .select({
        examTypeId: unitExamOffers.examTypeId,
        examTypeName: name,
        capacityPerSlot: unitExamOffers.capacityPerSlot,
        isActive: unitExamOffers.isActive,
      })
      .from(unitExamOffers)
      .innerJoin(examTypes, eq(examTypes.id, unitExamOffers.examTypeId))
      .where(eq(unitExamOffers.unitId, unitId))
      .orderBy(sql`lower(${name})`, asc(examTypes.id));
  }

  saveOffer(unitId: string, examTypeId: string, input: SaveOfferInput, actor: Actor): Promise<void> {
    return this.db.transaction(async (tx) => {
      await lockRow(tx, 'unit', unitId);
      const offer = and(eq(bookings.unitId, unitId), eq(bookings.examTypeId, examTypeId));
      const lanesAbove = and(
        offer,
        eq(bookings.status, 'confirmed'),
        gt(bookings.endsAt, this.clock.now()),
        gt(bookings.lane, input.capacityPerSlot),
      );
      if ((await tx.$count(bookings, lanesAbove)) > 0) throw new InUseError(capacityInUse);
      await tx
        .insert(unitExamOffers)
        .values({ unitId, examTypeId, ...input })
        .onConflictDoUpdate({ target: [unitExamOffers.unitId, unitExamOffers.examTypeId], set: input });
      if (!input.isActive) await this.ensureUnused(tx, offer);
      await recordAudit(tx, {
        ...actor,
        action: 'unit_exam_offer.saved',
        entityType: 'unit',
        entityId: unitId,
        metadata: { examTypeId, ...input },
      });
    });
  }

  async policy(): Promise<Policy> {
    const [row] = await this.db.select(policyColumns).from(settings);
    return toPolicy(row);
  }

  savePolicy(input: PolicyInput, actor: Actor): Promise<Policy> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(settings)
        .set({ ...input, updatedBy: actor.actorId })
        .returning(policyColumns);
      await recordAudit(tx, {
        ...actor,
        action: 'policy.updated',
        entityType: 'settings',
        entityId: 'policy',
        metadata: input,
      });
      return toPolicy(row);
    });
  }

  private async ensureUnused(tx: Transaction, scope: SQL | undefined): Promise<void> {
    if (scope && (await hasActiveFuture(tx, scope, this.clock.now()))) throw new InUseError();
  }

  private async ensureRoom(tx: Transaction, entity: CatalogEntity): Promise<void> {
    const { table, isActive, limitLock } = lockable[entity];
    await tx.execute(sql`select pg_advisory_xact_lock(${LIMIT_LOCK_NAMESPACE}, ${limitLock})`);
    const active = await tx.$count(table, eq(isActive, true));
    if (active >= this.activeLimit) throw new CatalogLimitError(entity);
  }

  private createAudited<E extends CatalogEntity, Row extends { id: string; name: string; sourceLocale: Locale } & Record<TranslatableField<E>, string | null>>(
    entity: E,
    actor: Actor,
    locale: Locale,
    translations: LocaleTexts<TranslatableField<E>> | undefined,
    insert: (tx: Transaction) => Promise<Row[]>,
  ) {
    return this.db.transaction(async (tx) => {
      await this.ensureRoom(tx, entity);
      const [row] = await insert(tx);
      if (!row) throw new Error(`Insert into ${entity} returned no row`);
      const source = sourceTexts(entity, row);
      rejectUntranslatable(source, translations ?? {});
      await saveTranslations(tx, { entity, id: row.id, sourceLocale: locale, source, texts: translations ?? {} });
      await recordAudit(tx, {
        ...actor,
        action: `${entity}.created`,
        entityType: entity,
        entityId: row.id,
        metadata: { name: row.name },
      });
      const [described] = await withTranslationDetails(tx, entity, [row], locale);
      if (!described) throw new Error(`Created ${entity} could not be described`);
      return described;
    });
  }

  private updateAudited<
    E extends CatalogEntity,
    Input extends Translatable<{ name?: string | undefined; isActive?: boolean | undefined }>,
    Row extends { id: string; sourceLocale: Locale } & Record<TranslatableField<E>, string | null>,
  >(
    entity: E,
    id: string,
    { translations, ...input }: Input,
    actor: Actor,
    locale: Locale,
    update: (tx: Transaction, changes: Changes<Input>) => Promise<Row[]>,
    guard = allowAny,
  ) {
    return this.db.transaction(async (tx) => {
      const current = await lockRow(tx, entity, id);
      if (!current) return undefined;
      const fields: readonly string[] = fieldsOf(entity);
      const own = Object.fromEntries(Object.entries(input).filter(([key]) => fields.includes(key)));
      const { source, others } = splitTexts(entity, current.sourceLocale, textsByLocale(locale, own, translations));
      const changes = {
        ...Object.fromEntries(Object.entries(input).filter(([key, value]) => !fields.includes(key) && value !== undefined)),
        ...source,
      } as unknown as Changes<Input>;
      guard(current.name, changes);
      if (!current.isActive && changes.isActive === true) await this.ensureRoom(tx, entity);
      const [row] = await update(tx, changes);
      if (changes.isActive === false) await this.ensureUnused(tx, eq(lockable[entity].booked, id));
      if (!row) return undefined;
      const updated = sourceTexts(entity, row);
      rejectUntranslatable(updated, others);
      await saveTranslations(tx, {
        entity,
        id,
        sourceLocale: current.sourceLocale,
        previous: current.texts as SourceTexts<TranslatableField<E>>,
        source: updated,
        texts: others,
      });
      const audited = [...Object.keys(changes), ...(hasTexts(others) ? ['translations'] : [])];
      await recordAudit(tx, { ...actor, ...changeEntry(entity, id, changes.isActive, audited) });
      const [described] = await withTranslationDetails(tx, entity, [row], locale);
      return described;
    });
  }

  private async withHours<Row extends UnitRow>(
    rows: Row[],
    db: Pick<Database, 'select'> = this.db,
  ): Promise<(Row & Pick<Unit, 'hours'>)[]> {
    if (rows.length === 0) return [];
    const hours = await db
      .select({
        unitId: unitHours.unitId,
        weekday: unitHours.weekday,
        openMin: unitHours.openMin,
        closeMin: unitHours.closeMin,
      })
      .from(unitHours)
      .where(
        inArray(
          unitHours.unitId,
          rows.map((row) => row.id),
        ),
      );
    const hoursByUnit = new Map<string, HourRow[]>();
    for (const { unitId, ...hour } of hours) {
      const unitHoursList = hoursByUnit.get(unitId);
      if (unitHoursList) unitHoursList.push(hour);
      else hoursByUnit.set(unitId, [hour]);
    }
    return rows.map((row) => ({ ...row, hours: sortHours(hoursByUnit.get(row.id) ?? []) }));
  }
}

interface LockedRow {
  name: string;
  isActive: boolean;
  sourceLocale: Locale;
  texts: Record<string, string | null>;
}

async function lockRow(tx: Transaction, entity: CatalogEntity, id: string): Promise<LockedRow | undefined> {
  const { table, id: idColumn, name, isActive, sourceLocale, texts } = lockable[entity];
  const [row] = await tx
    .select({ name, isActive, sourceLocale, ...texts })
    .from(table)
    .where(eq(idColumn, id))
    .for('no key update');
  if (!row) return undefined;
  const values = row as Record<string, unknown>;
  return {
    name: row.name,
    isActive: Boolean(row.isActive),
    sourceLocale: row.sourceLocale as Locale,
    texts: Object.fromEntries(Object.keys(texts).map((key) => [key, (values[key] as string | null) ?? null])),
  };
}

function hasKeys(value: object): boolean {
  return Object.keys(value).length > 0;
}

async function replaceHours(tx: Transaction, unitId: string, hours: HourRow[]): Promise<void> {
  await tx.delete(unitHours).where(eq(unitHours.unitId, unitId));
  if (hours.length > 0) await tx.insert(unitHours).values(hours.map((hour) => ({ ...hour, unitId })));
}

function toPolicy(row: PolicyRow | undefined): Policy {
  if (!row) throw new Error('Settings row is missing');
  return { ...row, updatedAt: row.updatedAt.toISOString() };
}

function sortHours(hours: HourRow[]): HourRow[] {
  return [...hours].sort((a, b) => a.weekday - b.weekday);
}

function changeEntry(entityType: CatalogEntity, entityId: string, isActive: boolean | undefined, fields: string[]) {
  const change = isActive === false ? 'deactivated' : isActive === true ? 'activated' : 'updated';
  const action: AuditAction = `${entityType}.${change}`;
  return { action, entityType, entityId, metadata: { fields } };
}
