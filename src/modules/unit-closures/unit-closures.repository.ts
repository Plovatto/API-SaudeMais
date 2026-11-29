import { and, asc, count, desc, eq, gte, inArray, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { readSnapshot, type Database, type Transaction } from '../../database/pg-client.js';
import { bookings, isActiveFuture } from '../../database/schema/bookings.js';
import { examTypes, units } from '../../database/schema/catalog.js';
import { contentTranslations } from '../../database/schema/content-translations.js';
import { doctorProfiles } from '../../database/schema/doctor-profiles.js';
import { unitClosures, type ClosureKind } from '../../database/schema/unit-closures.js';
import { users } from '../../database/schema/users.js';
import { recordAudit, type Actor } from '../../lib/audit.js';
import type { Locale } from '../../lib/locale.js';
import { pageOf, type Page, type Pagination } from '../../lib/pagination.js';
import { civilPeriodIn, CLINIC_TIME_ZONE } from '../../lib/time.js';
import { catalogName } from '../catalog/catalog.names.js';
import { closedDatesFrom, closuresOf, type DayPeriod } from './unit-closures.availability.js';
import { MAX_DOCTOR_CLOSURES, type AffectedBooking, type ClosuresQuery } from './unit-closures.model.js';

export interface ClosureTarget {
  unitIds: string[] | null;
  periods: DayPeriod[];
}

export interface NewClosure {
  startsOn: string;
  endsOn: string;
  kind: ClosureKind;
  reason: string;
  sourceLocale: Locale;
}

export interface StoredClosure {
  id: string;
  unit: { id: string; name: string } | null;
  startsOn: string;
  endsOn: string;
  kind: ClosureKind;
  reason: string;
  sourceLocale: Locale | null;
  createdAt: Date;
}

export type DoctorStoredClosure = Omit<StoredClosure, 'unit' | 'createdAt'> & { allUnits: boolean };

const doctorUsers = alias(users, 'doctor_users');

const closureColumns = (locale: Locale) => ({
  id: unitClosures.id,
  unitId: unitClosures.unitId,
  unitName: catalogName('unit', locale),
  startsOn: unitClosures.startsOn,
  endsOn: unitClosures.endsOn,
  kind: unitClosures.kind,
  reason: unitClosures.reason,
  sourceLocale: unitClosures.sourceLocale,
  createdAt: unitClosures.createdAt,
});

type ClosureRow = Awaited<ReturnType<typeof selectClosures>>[number];

function selectClosures(db: Pick<Database, 'select'>, locale: Locale) {
  return db
    .select(closureColumns(locale))
    .from(unitClosures)
    .leftJoin(units, eq(units.id, unitClosures.unitId))
    .$dynamic();
}

function toStored({ unitId, unitName, ...row }: ClosureRow): StoredClosure {
  return { ...row, unit: unitId === null ? null : { id: unitId, name: unitName } };
}

export function bookingScope({ unitIds, periods }: ClosureTarget): SQL {
  const ranges = periods.map((period) => {
    const { start, end } = civilPeriodIn(CLINIC_TIME_ZONE, period);
    return and(gte(bookings.startsAt, start), lt(bookings.startsAt, end));
  });
  return and(unitIds === null ? undefined : inArray(bookings.unitId, unitIds), or(...ranges)) ?? sql`false`;
}

const whenFilters = (today: string) => ({
  upcoming: { where: gte(unitClosures.endsOn, today), order: [asc(unitClosures.startsOn), asc(unitClosures.id)] },
  past: { where: lt(unitClosures.endsOn, today), order: [desc(unitClosures.endsOn), desc(unitClosures.id)] },
});

export class UnitClosuresRepository {
  constructor(private readonly db: Database) {}

  transaction<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.db.transaction(work);
  }

  async page({ when, page, pageSize }: ClosuresQuery, today: string, locale: Locale): Promise<Page<StoredClosure>> {
    const { where, order } = whenFilters(today)[when];
    const query = selectClosures(this.db, locale)
      .where(where)
      .orderBy(...order)
      .$dynamic();
    const result = await pageOf(query, { page, pageSize }, () => this.db.$count(unitClosures, where));
    return { ...result, items: result.items.map(toStored) };
  }

  async impact(target: ClosureTarget, pagination: Pagination, now: Date, locale: Locale): Promise<Page<AffectedBooking>> {
    const where = and(isActiveFuture(now), bookingScope(target));
    return this.db.transaction(async (tx) => {
      const query = tx
        .select({
          id: bookings.id,
          kind: bookings.kind,
          startsAt: bookings.startsAt,
          patientName: users.fullName,
          unit: { id: units.id, name: catalogName('unit', locale) },
          doctorName: doctorUsers.fullName,
          examName: sql<string | null>`case when ${examTypes.id} is null then null else ${catalogName('exam_type', locale)} end`,
        })
        .from(bookings)
        .innerJoin(users, eq(users.id, bookings.patientId))
        .innerJoin(units, eq(units.id, bookings.unitId))
        .leftJoin(doctorUsers, eq(doctorUsers.id, bookings.doctorId))
        .leftJoin(examTypes, eq(examTypes.id, bookings.examTypeId))
        .where(where)
        .orderBy(asc(bookings.startsAt), asc(bookings.id))
        .$dynamic();
      const result = await pageOf(query, pagination, async () => {
        const [row] = await tx.select({ total: count() }).from(bookings).where(where);
        return row?.total ?? 0;
      });
      return { ...result, items: result.items.map((row) => ({ ...row, startsAt: row.startsAt.toISOString() })) };
    }, readSnapshot);
  }

  async lockUnits(tx: Transaction, unitIds: string[] | null): Promise<boolean> {
    const locked = await tx
      .select({ id: units.id })
      .from(units)
      .where(unitIds === null ? undefined : inArray(units.id, unitIds))
      .orderBy(asc(units.id))
      .for('no key update');
    return unitIds === null || locked.length === unitIds.length;
  }

  async insert(
    tx: Transaction,
    unitIds: string[] | null,
    closures: NewClosure[],
    createdBy: string,
  ): Promise<{ created: string[]; all: string[] }> {
    const rows = (unitIds ?? [null]).flatMap((unitId) => closures.map((closure) => ({ ...closure, unitId, createdBy })));
    const created = await tx
      .insert(unitClosures)
      .values(rows)
      .onConflictDoNothing({ target: [unitClosures.unitId, unitClosures.startsOn, unitClosures.endsOn] })
      .returning({ id: unitClosures.id });
    const all = await tx
      .select({ id: unitClosures.id })
      .from(unitClosures)
      .where(
        or(
          ...rows.map((row) =>
            and(
              row.unitId === null ? isNull(unitClosures.unitId) : eq(unitClosures.unitId, row.unitId),
              eq(unitClosures.startsOn, row.startsOn),
              eq(unitClosures.endsOn, row.endsOn),
            ),
          ),
        ),
      );
    return { created: created.map((row) => row.id), all: all.map((row) => row.id) };
  }

  async byIds(tx: Transaction, ids: string[], locale: Locale): Promise<StoredClosure[]> {
    if (ids.length === 0) return [];
    const rows = await selectClosures(tx, locale)
      .where(inArray(unitClosures.id, ids))
      .orderBy(asc(unitClosures.startsOn), asc(unitClosures.id));
    return rows.map(toStored);
  }

  async auditCreated(tx: Transaction, actor: Actor, closures: StoredClosure[]): Promise<void> {
    for (const closure of closures) {
      await recordAudit(tx, {
        ...actor,
        action: 'unit_closure.created',
        entityType: 'unit_closure',
        entityId: closure.id,
        metadata: {
          unitId: closure.unit?.id ?? null,
          startsOn: closure.startsOn,
          endsOn: closure.endsOn,
          kind: closure.kind,
        },
      });
    }
  }

  auditCancelled(
    tx: Transaction,
    actor: Actor,
    closure: StoredClosure,
    unitIds: string[] | null,
    cancelledBookings: number,
  ): Promise<void> {
    return recordAudit(tx, {
      ...actor,
      action: 'unit_closure.bookings_cancelled',
      entityType: 'unit_closure',
      entityId: closure.id,
      metadata: {
        units: unitIds?.length ?? null,
        startsOn: closure.startsOn,
        endsOn: closure.endsOn,
        cancelledBookings,
      },
    });
  }

  remove(id: string, today: string, actor: Actor): Promise<'missing' | 'started' | 'deleted'> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx.select().from(unitClosures).where(eq(unitClosures.id, id)).for('update');
      if (!row) return 'missing';
      if (row.startsOn <= today) return 'started';
      await tx.delete(unitClosures).where(eq(unitClosures.id, id));
      await tx
        .delete(contentTranslations)
        .where(and(eq(contentTranslations.entityType, 'unit_closure'), eq(contentTranslations.entityId, id)));
      await recordAudit(tx, {
        ...actor,
        action: 'unit_closure.deleted',
        entityType: 'unit_closure',
        entityId: id,
        metadata: { unitId: row.unitId, startsOn: row.startsOn, endsOn: row.endsOn, kind: row.kind },
      });
      return 'deleted';
    });
  }

  holidayFacts(period: DayPeriod, now: Date): Promise<{ registered: string[]; affected: Map<string, number> }> {
    return this.db.transaction(async (tx) => {
      const { start, end } = civilPeriodIn(CLINIC_TIME_ZONE, period);
      const day = sql<string>`to_char(${bookings.startsAt} at time zone ${CLINIC_TIME_ZONE}, 'YYYY-MM-DD')`;
      const rows = await tx
        .select({ day, total: count() })
        .from(bookings)
        .where(and(isActiveFuture(now), gte(bookings.startsAt, start), lt(bookings.startsAt, end)))
        .groupBy(sql`1`);
      return {
        registered: await closedDatesFrom(tx, null, period),
        affected: new Map(rows.map((row) => [row.day, row.total])),
      };
    }, readSnapshot);
  }

  async ofDoctor(doctorId: string, today: string): Promise<DoctorStoredClosure[] | undefined> {
    return this.db.transaction(async (tx) => {
      const [profile] = await tx
        .select({ unitId: doctorProfiles.unitId })
        .from(doctorProfiles)
        .where(eq(doctorProfiles.userId, doctorId));
      if (!profile) return undefined;
      const rows = await tx
        .select({
          id: unitClosures.id,
          startsOn: unitClosures.startsOn,
          endsOn: unitClosures.endsOn,
          kind: unitClosures.kind,
          reason: unitClosures.reason,
          sourceLocale: unitClosures.sourceLocale,
          allUnits: sql<boolean>`${unitClosures.unitId} is null`,
        })
        .from(unitClosures)
        .where(and(closuresOf(profile.unitId), gte(unitClosures.endsOn, today)))
        .orderBy(asc(unitClosures.startsOn), asc(unitClosures.id))
        .limit(MAX_DOCTOR_CLOSURES);
      return rows;
    }, readSnapshot);
  }
}
