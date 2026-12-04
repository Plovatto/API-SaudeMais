import { and, eq, gt, gte, isNull, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import { runAfterCommit, type AfterCommit, type Database, type Transaction } from '../../database/pg-client.js';
import { settings } from '../../database/schema/catalog.js';
import { sessions } from '../../database/schema/sessions.js';
import { pendingSignUps } from '../../database/schema/sign-ups.js';
import type { Locale } from '../../database/schema/locales.js';
import { termsAcceptances, userRoles, users, type Role, type Sex } from '../../database/schema/users.js';
import { translate } from '../../lib/messages.js';
import { readSettings } from '../../lib/settings.js';
import { isoOrNull } from '../../lib/time.js';
import { deletedAccountName } from './user.messages.js';
import type { Profile, PublicUser } from './user.model.js';

const userColumns = {
  id: users.id,
  fullName: users.fullName,
  email: users.email,
  phone: users.phone,
  locale: users.locale,
  localeChosen: users.localeChosen,
};

export const publicUserColumns = {
  ...userColumns,
  roles: sql<
    Role[]
  >`array(select ${userRoles.role} from ${userRoles} where ${userRoles.userId} = ${users.id} order by ${userRoles.role})`,
};

type NamedUser = Pick<typeof users, 'fullName' | 'anonymizedAt'>;

export function shownName(person: NamedUser = users): SQL<string> {
  return sql<string>`case when ${person.anonymizedAt} is null then ${person.fullName} else ${translate(deletedAccountName)} end`;
}

export function hasRole(role: Role): SQL<boolean> {
  return sql<boolean>`exists (select 1 from ${userRoles} where ${userRoles.userId} = ${users.id} and ${userRoles.role} = ${role})`;
}

export function otherActiveAdmins(db: Pick<Database, '$count'>, exceptId: string): Promise<number> {
  return db.$count(users, and(ne(users.id, exceptId), isNull(users.deactivatedAt), hasRole('admin')));
}

export function hasOnlyRole(role: Role): SQL<boolean> {
  return sql<boolean>`${hasRole(role)} and not exists (select 1 from ${userRoles} where ${userRoles.userId} = ${users.id} and ${userRoles.role} <> ${role})`;
}

export const ownCpf = sql<string | null>`coalesce(${users.cpf}, ${users.heldCpf})`;

const firstCpf = (cpf: string) => sql`coalesce(${users.cpf}, case when ${users.heldCpf} is null then ${cpf} end)`;

export const identityComplete = sql<boolean>`(${ownCpf} is not null and ${users.sex} is not null and ${users.birthDate} is not null)`;

const ADMIN_SET_LOCK = 727_003;

export async function lockAdminSet(tx: Transaction): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(${ADMIN_SET_LOCK}, 0)`);
}

const EMAIL_LOCK = 727_006;

export async function lockEmail(tx: Transaction, email: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(${EMAIL_LOCK}, hashtext(lower(${email})))`);
}

type Writer = Pick<Database, 'update' | 'delete'>;

export async function applyNewPassword(
  db: Writer,
  userId: string,
  passwordHash: string,
  keepSessionId: string | null,
  now: Date,
): Promise<void> {
  await db.update(users).set({ passwordHash, passwordChangedAt: now }).where(eq(users.id, userId));
  if (keepSessionId) {
    await db
      .update(sessions)
      .set({ createdAt: now })
      .where(and(eq(sessions.id, keepSessionId), gt(sessions.expiresAt, now)));
  }
  await db
    .delete(sessions)
    .where(and(eq(sessions.userId, userId), keepSessionId ? ne(sessions.id, keepSessionId) : undefined));
}

export interface PatientIdentity {
  cpf: string;
  sex: Sex;
  birthDate: string;
}

export interface ProfileChanges {
  fullName?: string;
  phone?: string | null;
  birthDate?: string;
  sex?: Sex;
  locale?: Locale;
  localeChosen?: boolean;
}

export interface NewUser {
  fullName: string;
  email: string;
  phone: string | undefined;
  passwordHash: string;
  roles: Role[];
  termsVersion: string | null;
  locale?: Locale | undefined;
  grantedBy?: string | undefined;
  identity?: PatientIdentity | undefined;
  holdCpf?: boolean | undefined;
  now: Date;
}

export async function insertAccount(
  tx: Transaction,
  { fullName, email, phone, passwordHash, roles, termsVersion, locale, grantedBy, identity, holdCpf, now }: NewUser,
): Promise<PublicUser> {
  await tx.delete(pendingSignUps).where(eq(pendingSignUps.email, email));
  const stored = identity && holdCpf ? { ...identity, cpf: null, heldCpf: identity.cpf } : identity;
  const [row] = await tx
    .insert(users)
    .values({ fullName, email, phone, passwordHash, locale, ...stored })
    .returning(userColumns);
  if (!row) throw new Error('User insert returned no row');
  await tx.insert(userRoles).values(roles.map((role) => ({ userId: row.id, role, grantedBy, grantedAt: now })));
  if (termsVersion) await tx.insert(termsAcceptances).values({ userId: row.id, termsVersion, acceptedAt: now });
  return { ...row, roles: [...roles].sort() };
}

interface LoginCandidate extends PublicUser {
  passwordHash: string;
  deactivatedAt: Date | null;
  anonymizedAt: Date | null;
}

interface NewSession {
  userId: string;
  tokenHash: string;
  remember: boolean;
  userAgent: string | null;
  ip: string | null;
  createdAt: Date;
  expiresAt: Date;
  absoluteExpiresAt: Date;
}

export interface ActiveSession {
  id: string;
  remember: boolean;
  lastUsedAt: Date;
  expiresAt: Date;
  absoluteExpiresAt: Date;
  user: PublicUser;
}

export class UserRepository {
  constructor(private readonly db: Database) {}

  async hasSessionFrom(email: string, ip: string, now: Date): Promise<boolean> {
    const [row] = await this.db
      .select({ id: sessions.id })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(and(eq(users.email, email), sql`${sessions.ip} = ${ip}::inet`, gt(sessions.expiresAt, now)))
      .limit(1);
    return row !== undefined;
  }

  async createUser(
    account: NewUser,
    onCreated?: (tx: Transaction, user: PublicUser) => Promise<AfterCommit>,
  ): Promise<PublicUser> {
    const [user, afterCommit] = await this.db.transaction(async (tx) => {
      await lockEmail(tx, account.email);
      const created = await insertAccount(tx, account);
      return [created, await onCreated?.(tx, created)] as const;
    });
    runAfterCommit(afterCommit);
    return user;
  }

  settleAdminBootstrap(now: Date): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      await lockAdminSet(tx);
      const { bootstrappedAt } = await readSettings(tx, { bootstrappedAt: settings.adminBootstrappedAt });
      if (bootstrappedAt) return true;
      if ((await tx.$count(users, hasRole('admin'))) === 0) return false;
      await tx.update(settings).set({ adminBootstrappedAt: now });
      return true;
    });
  }

  async markAdminBootstrapped(now: Date): Promise<void> {
    await this.db.update(settings).set({ adminBootstrappedAt: now });
  }

  async grantRoles(userId: string, roles: Role[], now: Date): Promise<void> {
    await this.db
      .insert(userRoles)
      .values(roles.map((role) => ({ userId, role, grantedAt: now })))
      .onConflictDoNothing();
  }

  async findLoginCandidate(email: string): Promise<LoginCandidate | undefined> {
    const [candidate] = await this.db
      .select({
        ...publicUserColumns,
        passwordHash: users.passwordHash,
        deactivatedAt: users.deactivatedAt,
        anonymizedAt: users.anonymizedAt,
      })
      .from(users)
      .where(eq(users.email, email));
    return candidate;
  }

  async findProfile(id: string): Promise<Profile | undefined> {
    const [row] = await this.db
      .select({
        ...publicUserColumns,
        birthDate: users.birthDate,
        cpf: ownCpf,
        sex: users.sex,
        identityComplete,
        passwordChangedAt: users.passwordChangedAt,
      })
      .from(users)
      .where(eq(users.id, id));
    return row && { ...row, passwordChangedAt: isoOrNull(row.passwordChangedAt) };
  }

  async findPasswordHash(id: string): Promise<string | undefined> {
    const [user] = await this.db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, id));
    return user?.passwordHash;
  }

  async updateProfile(id: string, changes: ProfileChanges, cpf?: string): Promise<boolean> {
    const updated = await this.db
      .update(users)
      .set({ ...changes, ...(cpf !== undefined && { cpf: firstCpf(cpf) }) })
      .where(and(eq(users.id, id), cpf === undefined ? undefined : or(isNull(ownCpf), eq(ownCpf, cpf))))
      .returning({ id: users.id });
    return updated.length > 0;
  }

  replacePassword(id: string, passwordHash: string, keepSessionId: string, now: Date): Promise<void> {
    return this.db.transaction((tx) => applyNewPassword(tx, id, passwordHash, keepSessionId, now));
  }

  async listActiveSessions(userId: string, now: Date) {
    return this.db
      .select({
        id: sessions.id,
        userAgent: sessions.userAgent,
        createdAt: sessions.createdAt,
        lastUsedAt: sessions.lastUsedAt,
        expiresAt: sessions.expiresAt,
      })
      .from(sessions)
      .where(and(eq(sessions.userId, userId), gt(sessions.expiresAt, now)))
      .orderBy(sql`${sessions.lastUsedAt} desc`);
  }

  async deleteSessionsOf(userId: string, exceptId: string | null): Promise<void> {
    await this.db
      .delete(sessions)
      .where(and(eq(sessions.userId, userId), exceptId ? ne(sessions.id, exceptId) : undefined));
  }

  createSession(session: NewSession, verifiedPasswordHash?: string): Promise<string | undefined> {
    return this.db.transaction(async (tx) => {
      if (verifiedPasswordHash !== undefined) {
        const [current] = await tx
          .select({ passwordHash: users.passwordHash })
          .from(users)
          .where(eq(users.id, session.userId))
          .for('share');
        if (current?.passwordHash !== verifiedPasswordHash) return undefined;
      }
      const [created] = await tx
        .insert(sessions)
        .values({ ...session, lastUsedAt: session.createdAt })
        .returning({ id: sessions.id });
      if (!created) throw new Error('Session insert returned no row');
      return created.id;
    });
  }

  async pruneSessions(userId: string, keepId: string, now: Date, limit: number): Promise<string[]> {
    const overLimit = sql`${sessions.id} not in (select ${sessions.id} from ${sessions} where ${sessions.userId} = ${userId} and ${sessions.id} <> ${keepId} and ${sessions.expiresAt} > ${now} order by ${sessions.lastUsedAt} desc, ${sessions.id} desc limit ${limit - 1})`;
    const removed = await this.db
      .delete(sessions)
      .where(and(eq(sessions.userId, userId), ne(sessions.id, keepId), or(lte(sessions.expiresAt, now), overLimit)))
      .returning({ id: sessions.id });
    return removed.map(({ id }) => id);
  }

  async findActiveSession(tokenHash: string, now: Date): Promise<ActiveSession | undefined> {
    const [row] = await this.db
      .select({
        id: sessions.id,
        remember: sessions.remember,
        lastUsedAt: sessions.lastUsedAt,
        expiresAt: sessions.expiresAt,
        absoluteExpiresAt: sessions.absoluteExpiresAt,
        user: publicUserColumns,
      })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(
        and(
          eq(sessions.tokenHash, tokenHash),
          gt(sessions.expiresAt, now),
          isNull(users.deactivatedAt),
          or(isNull(users.passwordChangedAt), gte(sessions.createdAt, users.passwordChangedAt)),
        ),
      );
    return row;
  }

  async touchSession(id: string, lastUsedAt: Date, expiresAt: Date): Promise<void> {
    await this.db.update(sessions).set({ lastUsedAt, expiresAt }).where(eq(sessions.id, id));
  }

  async deleteSession(id: string): Promise<void> {
    await this.db.delete(sessions).where(eq(sessions.id, id));
  }

  async deleteOwnSession(userId: string, id: string): Promise<boolean> {
    const removed = await this.db
      .delete(sessions)
      .where(and(eq(sessions.id, id), eq(sessions.userId, userId)))
      .returning({ id: sessions.id });
    return removed.length > 0;
  }
}
