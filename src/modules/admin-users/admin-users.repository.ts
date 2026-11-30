import { and, asc, eq, ilike, inArray, isNotNull, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import type { Database, Transaction } from '../../database/pg-client.js';
import { bookings } from '../../database/schema/bookings.js';
import { settings, specialties, units } from '../../database/schema/catalog.js';
import { doctorProfiles, doctorSpecialties } from '../../database/schema/doctor-profiles.js';
import { sessions } from '../../database/schema/sessions.js';
import { userRoles, users, type Role } from '../../database/schema/users.js';
import { recordAudit, type AuditEntry } from '../../lib/audit.js';
import { maskedCpfOrNull } from '../../lib/cpf.js';
import type { Locale } from '../../lib/locale.js';
import { pageOf, type Page } from '../../lib/pagination.js';
import { likePattern, unaccentMatch } from '../../lib/search.js';
import { isoOrNull } from '../../lib/time.js';
import { futureBookingCounts, hasActiveFuture } from '../bookings/bookings.repository.js';
import { catalogName } from '../catalog/catalog.names.js';
import {
  saveDoctorProfile,
  specialtiesOf,
  specialtyIdsOf,
  type DoctorProfileRow,
  type DoctorSpecialtyInput,
} from '../doctors/doctor-specialties.js';
import { hasOnlyRole, hasRole, publicUserColumns } from '../users/user.repository.js';
import type { AdminUser, AdminUserDetail, DoctorProfile, UsersQuery } from './admin-users.model.js';

const ADMIN_SET_LOCK = 727_003;

const adminUserColumns = {
  ...publicUserColumns,
  cpf: users.cpf,
  deactivatedAt: users.deactivatedAt,
  anonymizedAt: users.anonymizedAt,
  createdAt: users.createdAt,
  exceedsSpecialtyLimit: sql<boolean>`(${hasRole('doctor')} and (select count(*) from ${doctorSpecialties} where ${doctorSpecialties.doctorId} = ${users.id}) > (select ${settings.maxDoctorSpecialties} from ${settings}))`,
};

type AdminUserRow = Omit<AdminUser, 'deactivatedAt' | 'anonymizedAt' | 'createdAt' | 'exceedsSpecialtyLimit'> & {
  exceedsSpecialtyLimit: boolean | null;
  deactivatedAt: Date | null;
  anonymizedAt: Date | null;
  createdAt: Date;
};

export interface LockedUser {
  id: string;
  email: string;
  cpf: string | null;
  roles: Role[];
  deactivatedAt: Date | null;
  anonymizedAt: Date | null;
}

interface ProfileRow extends DoctorProfileRow {
  specialtyIds: string[];
}

export interface ListedSpecialty {
  id: string;
  council: string;
  isActive: boolean;
}

function toAdminUser({ cpf, deactivatedAt, anonymizedAt, createdAt, exceedsSpecialtyLimit, ...row }: AdminUserRow): AdminUser {
  return {
    ...row,
    cpf: maskedCpfOrNull(cpf),
    exceedsSpecialtyLimit: exceedsSpecialtyLimit === true,
    deactivatedAt: isoOrNull(deactivatedAt),
    anonymizedAt: isoOrNull(anonymizedAt),
    createdAt: createdAt.toISOString(),
  };
}

export class AdminUserRepository {
  constructor(private readonly db: Database) {}

  get reader(): Pick<Database, '$count' | 'select'> {
    return this.db;
  }

  async page({ search, role, status, page, pageSize }: UsersQuery): Promise<Page<AdminUser>> {
    const filters: (SQL | undefined)[] = [
      search
        ? or(
            unaccentMatch(users.fullName, search),
            and(isNull(users.anonymizedAt), ilike(users.email, likePattern(search))),
          )
        : undefined,
      role === 'patient' ? hasOnlyRole(role) : role ? hasRole(role) : undefined,
      status === 'active'
        ? isNull(users.deactivatedAt)
        : status === 'inactive'
          ? isNotNull(users.deactivatedAt)
          : undefined,
    ];
    const where = and(...filters);
    const query = this.db
      .select(adminUserColumns)
      .from(users)
      .where(where)
      .orderBy(asc(users.fullName), asc(users.id))
      .$dynamic();
    const result = await pageOf(query, { page, pageSize }, () => this.db.$count(users, where));
    return { ...result, items: result.items.map(toAdminUser) };
  }

  async detail(id: string, locale: Locale): Promise<AdminUserDetail | undefined> {
    const [row] = await this.db.select(adminUserColumns).from(users).where(eq(users.id, id));
    if (!row) return undefined;
    const doctorProfile = row.roles.includes('doctor') ? await this.profileOf(this.db, id, locale) : undefined;
    return { ...toAdminUser(row), doctorProfile: doctorProfile ?? null };
  }

  mutate<T>(id: string, work: (tx: Transaction, user: LockedUser) => Promise<T>, adminSet = false) {
    return this.db.transaction(async (tx): Promise<T | undefined> => {
      if (adminSet) await tx.execute(sql`select pg_advisory_xact_lock(${ADMIN_SET_LOCK}, 0)`);
      const [user] = await tx
        .select({
          id: users.id,
          email: users.email,
          cpf: users.cpf,
          roles: publicUserColumns.roles,
          deactivatedAt: users.deactivatedAt,
          anonymizedAt: users.anonymizedAt,
        })
        .from(users)
        .where(eq(users.id, id))
        .for('no key update');
      return user ? work(tx, user) : undefined;
    });
  }

  async isActiveAdmin(db: Pick<Database, '$count'>, id: string): Promise<boolean> {
    const total = await db.$count(users, and(eq(users.id, id), isNull(users.deactivatedAt), hasRole('admin')));
    return total > 0;
  }

  async otherActiveAdmins(tx: Transaction, exceptId: string): Promise<number> {
    return tx.$count(users, and(ne(users.id, exceptId), isNull(users.deactivatedAt), hasRole('admin')));
  }

  async updateUser(tx: Transaction, id: string, changes: { fullName?: string; phone?: string | null; cpf?: string }) {
    await tx.update(users).set(changes).where(eq(users.id, id));
  }

  async setDeactivated(tx: Transaction, id: string, deactivatedAt: Date | null) {
    await tx.update(users).set({ deactivatedAt }).where(eq(users.id, id));
    if (deactivatedAt) await tx.delete(sessions).where(eq(sessions.userId, id));
  }

  async grantRole(tx: Transaction, id: string, role: Role, grantedBy: string, now: Date) {
    await tx.insert(userRoles).values({ userId: id, role, grantedBy, grantedAt: now }).onConflictDoNothing();
  }

  async revokeRole(tx: Transaction, id: string, role: Role) {
    await tx.delete(userRoles).where(and(eq(userRoles.userId, id), eq(userRoles.role, role)));
  }

  lockSpecialties(tx: Transaction, ids: string[]): Promise<ListedSpecialty[]> {
    return tx
      .select({ id: specialties.id, council: specialties.council, isActive: specialties.isActive })
      .from(specialties)
      .where(inArray(specialties.id, ids))
      .orderBy(asc(specialties.id))
      .for('share');
  }

  async specialtyLimit(tx: Transaction): Promise<number> {
    const [row] = await tx.select({ limit: settings.maxDoctorSpecialties }).from(settings).for('share');
    if (!row) throw new Error('Settings row is missing');
    return row.limit;
  }

  hasFutureAppointmentsIn(tx: Transaction, doctorId: string, specialtyIds: string[], now: Date): Promise<boolean> {
    return hasActiveFuture(tx, and(eq(bookings.doctorId, doctorId), inArray(bookings.specialtyId, specialtyIds)), now);
  }

  async unitIsActive(tx: Transaction, id: string): Promise<boolean> {
    const rows = await tx
      .select({ id: units.id })
      .from(units)
      .where(and(eq(units.id, id), eq(units.isActive, true)))
      .for('share');
    return rows.length > 0;
  }

  async profileRow(tx: Transaction, userId: string, lock = false): Promise<ProfileRow | undefined> {
    const query = tx
      .select({
        council: doctorProfiles.council,
        unitId: doctorProfiles.unitId,
        registryNumber: doctorProfiles.registryNumber,
        registryUf: doctorProfiles.registryUf,
      })
      .from(doctorProfiles)
      .where(eq(doctorProfiles.userId, userId));
    const [row] = await (lock ? query.for('no key update') : query);
    if (!row) return undefined;
    return { ...row, specialtyIds: await specialtyIdsOf(tx, userId) };
  }

  saveProfile(tx: Transaction, userId: string, profile: DoctorProfileRow, list: DoctorSpecialtyInput[]) {
    return saveDoctorProfile(tx, userId, profile, list);
  }

  async updateProfile(tx: Transaction, userId: string, { unitId, registryNumber, registryUf }: DoctorProfileRow) {
    await tx.update(doctorProfiles).set({ unitId, registryNumber, registryUf }).where(eq(doctorProfiles.userId, userId));
  }

  futureBookingCounts(userId: string, now: Date, db: Pick<Database, 'select'> = this.db) {
    return futureBookingCounts(db, userId, now);
  }

  audit(entry: AuditEntry, db: Pick<Database, 'insert'> = this.db) {
    return recordAudit(db, entry);
  }

  private async profileOf(
    db: Pick<Database, 'select'>,
    userId: string,
    locale: Locale,
  ): Promise<DoctorProfile | undefined> {
    const [row] = await db
      .select({
        council: doctorProfiles.council,
        unitId: doctorProfiles.unitId,
        unitName: catalogName('unit', locale),
        registryNumber: doctorProfiles.registryNumber,
        registryUf: doctorProfiles.registryUf,
      })
      .from(doctorProfiles)
      .innerJoin(units, eq(units.id, doctorProfiles.unitId))
      .where(eq(doctorProfiles.userId, userId));
    if (!row) return undefined;
    const listed = await specialtiesOf(db, [userId], locale);
    return { ...row, specialties: listed.get(userId) ?? [] };
  }
}
