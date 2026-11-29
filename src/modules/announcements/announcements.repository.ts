import { and, desc, eq, gt, inArray, isNull, lte, notExists, or, sql, type SQL } from 'drizzle-orm';
import type { Database, Transaction } from '../../database/pg-client.js';
import {
  announcementDismissals,
  announcements,
  announcementSpecialties,
  announcementUnits,
  announcementViews,
} from '../../database/schema/announcements.js';
import { specialties, units } from '../../database/schema/catalog.js';
import { userRoles, users, type Role } from '../../database/schema/users.js';
import type { Locale } from '../../lib/locale.js';
import { pageOf, type Page } from '../../lib/pagination.js';
import { withTranslationDetails } from '../content-translations/content-translations.repository.js';
import { draftTargets, reaches, storedTargets } from './announcements.audience.js';
import {
  MAX_VISIBLE_ANNOUNCEMENTS,
  reportedCount,
  type Announcement,
  type AnnouncementAudience,
  type AnnouncementsQuery,
  type AnnouncementStatus,
  type VisibleAnnouncement,
} from './announcements.model.js';

type AudienceTable = typeof announcementUnits | typeof announcementSpecialties;
type ReceiptTable = typeof announcementViews | typeof announcementDismissals;

const targetIds = (table: AudienceTable) =>
  sql<string[]>`coalesce((select array_agg(${table.targetId}::text order by ${table.targetId}) from ${table} where ${eq(table.announcementId, announcements.id)}), '{}')`;

const receiptCount = (table: ReceiptTable) =>
  sql<number>`(select count(*) from ${table} where ${eq(table.announcementId, announcements.id)})`.mapWith(Number);

const announcementColumns = {
  id: announcements.id,
  title: announcements.title,
  body: announcements.body,
  severity: announcements.severity,
  audienceRoles: announcements.audienceRoles,
  audienceUnitIds: targetIds(announcementUnits),
  audienceSpecialtyIds: targetIds(announcementSpecialties),
  seenCount: receiptCount(announcementViews),
  dismissedCount: receiptCount(announcementDismissals),
  startsAt: announcements.startsAt,
  endsAt: announcements.endsAt,
  createdAt: announcements.createdAt,
  updatedAt: announcements.updatedAt,
  sourceLocale: announcements.sourceLocale,
};

type Row = typeof announcements.$inferSelect;
type Stored = Pick<
  Row,
  'id' | 'title' | 'body' | 'severity' | 'audienceRoles' | 'startsAt' | 'endsAt' | 'createdAt' | 'updatedAt' | 'sourceLocale'
> & { audienceUnitIds: string[]; audienceSpecialtyIds: string[]; seenCount: number; dismissedCount: number };
export type NewAnnouncement = typeof announcements.$inferInsert;
export type AnnouncementChanges = Partial<
  Pick<Row, 'title' | 'body' | 'severity' | 'audienceRoles' | 'startsAt' | 'endsAt'>
> &
  Pick<Row, 'updatedBy'>;

const statusFilters = (now: Date): Record<AnnouncementStatus, SQL | undefined> => ({
  scheduled: gt(announcements.startsAt, now),
  active: and(lte(announcements.startsAt, now), or(isNull(announcements.endsAt), gt(announcements.endsAt, now))),
  ended: lte(announcements.endsAt, now),
});

export function statusAt(row: Pick<Row, 'startsAt' | 'endsAt'>, now: Date): AnnouncementStatus {
  if (row.startsAt > now) return 'scheduled';
  return row.endsAt && row.endsAt <= now ? 'ended' : 'active';
}

type Described = 'translations' | 'staleTranslations';
type StoredAnnouncement = Omit<Announcement, Described>;

function toAnnouncement(row: Stored, now: Date): StoredAnnouncement {
  return {
    ...row,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt?.toISOString() ?? null,
    status: statusAt(row, now),
    seenCount: reportedCount(row.seenCount, row),
    dismissedCount: reportedCount(row.dismissedCount, row),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const CRITICAL_FIRST = sql`case ${announcements.severity} when 'critical' then 0 else 1 end`;

export interface AudienceTargets {
  unitIds: readonly string[];
  specialtyIds: readonly string[];
}

export class AnnouncementsRepository {
  constructor(private readonly db: Database) {}

  transaction<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.db.transaction(work);
  }

  async page({ status, page, pageSize }: AnnouncementsQuery, now: Date, locale: Locale): Promise<Page<Announcement>> {
    const where = status ? statusFilters(now)[status] : undefined;
    const query = this.db
      .select(announcementColumns)
      .from(announcements)
      .where(where)
      .orderBy(desc(announcements.id))
      .$dynamic();
    const result = await pageOf(query, { page, pageSize }, () => this.db.$count(announcements, where));
    const items = result.items.map((row) => toAnnouncement(row, now));
    return { ...result, items: await withTranslationDetails(this.db, 'announcement', items, locale) };
  }

  async visible(userId: string, role: Role, now: Date): Promise<(VisibleAnnouncement & Pick<Row, 'sourceLocale'>)[]> {
    const rows = await this.db
      .select({
        id: announcements.id,
        title: announcements.title,
        body: announcements.body,
        severity: announcements.severity,
        startsAt: announcements.startsAt,
        endsAt: announcements.endsAt,
        sourceLocale: announcements.sourceLocale,
      })
      .from(announcements)
      .where(and(this.reachable(userId, role, now), this.notDismissed(userId)))
      .orderBy(CRITICAL_FIRST, desc(announcements.startsAt), desc(announcements.id))
      .limit(MAX_VISIBLE_ANNOUNCEMENTS);
    return rows.map((row) => ({
      ...row,
      startsAt: row.startsAt.toISOString(),
      endsAt: row.endsAt?.toISOString() ?? null,
    }));
  }

  async recordViews(userId: string, ids: readonly string[], now: Date): Promise<void> {
    if (ids.length === 0) return;
    await this.db
      .insert(announcementViews)
      .values([...ids].sort().map((announcementId) => ({ userId, announcementId, at: now })))
      .onConflictDoNothing();
  }

  dismiss(userId: string, roles: readonly Role[], announcementId: string, now: Date): Promise<boolean> {
    if (roles.length === 0) return Promise.resolve(false);
    return this.db.transaction(async (tx) => {
      const visible = await tx
        .select({ id: announcements.id })
        .from(announcements)
        .where(and(eq(announcements.id, announcementId), or(...roles.map((role) => this.reachable(userId, role, now)))))
        .for('share');
      if (visible.length === 0) return false;
      await tx.insert(announcementViews).values({ userId, announcementId, at: now }).onConflictDoNothing();
      await tx.insert(announcementDismissals).values({ userId, announcementId, at: now }).onConflictDoNothing();
      return true;
    });
  }

  reach({ audienceRoles, audienceUnitIds, audienceSpecialtyIds }: AnnouncementAudience, now: Date): Promise<number> {
    const targets = draftTargets(audienceUnitIds, audienceSpecialtyIds);
    const holds = (role: Role) =>
      sql`exists (select 1 from ${userRoles} where ${and(eq(userRoles.userId, users.id), eq(userRoles.role, role))})`;
    return this.db.$count(
      users,
      and(
        isNull(users.deactivatedAt),
        or(...audienceRoles.map((role) => and(holds(role), reaches(role, users.id, targets, now)))),
      ),
    );
  }

  async missingTargets(tx: Transaction, { unitIds, specialtyIds }: AudienceTargets) {
    const [unitCount, specialtyCount] = await Promise.all([
      unitIds.length ? tx.$count(units, and(inArray(units.id, [...unitIds]), eq(units.isActive, true))) : 0,
      specialtyIds.length
        ? tx.$count(specialties, and(inArray(specialties.id, [...specialtyIds]), eq(specialties.isActive, true)))
        : 0,
    ]);
    return { units: unitCount < unitIds.length, specialties: specialtyCount < specialtyIds.length };
  }

  async targetsOf(tx: Transaction, id: string): Promise<AudienceTargets> {
    const [unitIds, specialtyIds] = await Promise.all([
      this.idsIn(tx, announcementUnits, id),
      this.idsIn(tx, announcementSpecialties, id),
    ]);
    return { unitIds, specialtyIds };
  }

  async replaceTargets(tx: Transaction, id: string, { unitIds, specialtyIds }: Partial<AudienceTargets>): Promise<void> {
    if (unitIds) await this.replace(tx, announcementUnits, id, unitIds);
    if (specialtyIds) await this.replace(tx, announcementSpecialties, id, specialtyIds);
  }

  async lock(tx: Transaction, id: string): Promise<Row | undefined> {
    const [row] = await tx.select().from(announcements).where(eq(announcements.id, id)).for('no key update');
    return row;
  }

  async insert(tx: Transaction, values: NewAnnouncement): Promise<string> {
    const [row] = await tx.insert(announcements).values(values).returning({ id: announcements.id });
    if (!row) throw new Error('Insert into announcements returned no row');
    return row.id;
  }

  async update(tx: Transaction, id: string, changes: AnnouncementChanges): Promise<void> {
    await tx.update(announcements).set(changes).where(eq(announcements.id, id));
  }

  async find(tx: Transaction, id: string, now: Date): Promise<StoredAnnouncement> {
    const [row] = await tx.select(announcementColumns).from(announcements).where(eq(announcements.id, id));
    if (!row) throw new Error('Announcement disappeared inside its transaction');
    return toAnnouncement(row, now);
  }

  async describe(tx: Transaction, row: StoredAnnouncement, locale: Locale): Promise<Announcement> {
    const [described] = await withTranslationDetails(tx, 'announcement', [row], locale);
    if (!described) throw new Error('Announcement could not be described');
    return described;
  }

  async remove(tx: Transaction, id: string): Promise<void> {
    await tx.delete(announcements).where(eq(announcements.id, id));
  }

  private reachable(userId: string, role: Role, now: Date): SQL | undefined {
    return and(
      statusFilters(now).active,
      sql`${announcements.audienceRoles} @> array[${role}]::text[]`,
      reaches(role, userId, storedTargets, now),
    );
  }

  private notDismissed(userId: string): SQL {
    return notExists(
      this.db
        .select({ one: sql`1` })
        .from(announcementDismissals)
        .where(and(eq(announcementDismissals.userId, userId), eq(announcementDismissals.announcementId, announcements.id))),
    );
  }

  private async idsIn(tx: Transaction, table: AudienceTable, id: string): Promise<string[]> {
    const rows = await tx.select({ id: table.targetId }).from(table).where(eq(table.announcementId, id));
    return rows.map((row) => row.id);
  }

  private async replace(tx: Transaction, table: AudienceTable, id: string, ids: readonly string[]): Promise<void> {
    await tx.delete(table).where(eq(table.announcementId, id));
    if (ids.length > 0) await tx.insert(table).values(ids.map((targetId) => ({ announcementId: id, targetId })));
  }
}
