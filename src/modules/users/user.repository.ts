import { and, eq, gt, gte, isNotNull, isNull, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import { runAfterCommit, type AfterCommit, type Database, type Transaction } from '../../database/pg-client.js';
import { sessions } from '../../database/schema/sessions.js';
import { termsAcceptances, userRoles, users, type Role } from '../../database/schema/users.js';
import { isoOrNull } from '../../lib/time.js';
import type { Profile, PublicUser } from './user.model.js';

const userColumns = { id: users.id, fullName: users.fullName, email: users.email, phone: users.phone };

export const publicUserColumns = {
  ...userColumns,
  roles: sql<
    Role[]
  >`array(select ${userRoles.role} from ${userRoles} where ${userRoles.userId} = ${users.id} order by ${userRoles.role})`,
};

export function hasRole(role: Role): SQL<boolean> {
  return sql<boolean>`exists (select 1 from ${userRoles} where ${userRoles.userId} = ${users.id} and ${userRoles.role} = ${role})`;
}

export const isVerified = isNotNull(users.emailVerifiedAt);

type Writer = Pick<Database, 'update' | 'delete'>;

export async function markVerified(db: Pick<Database, 'update'>, userId: string, now: Date): Promise<boolean> {
  const verified = await db
    .update(users)
    .set({ emailVerifiedAt: now })
    .where(and(eq(users.id, userId), isNull(users.emailVerifiedAt)))
    .returning({ id: users.id });
  return verified.length > 0;
}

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

async function acceptTerms(tx: Transaction, userId: string, termsVersion: string | null, acceptedAt: Date) {
  if (!termsVersion) return;
  await tx.insert(termsAcceptances).values({ userId, termsVersion, acceptedAt }).onConflictDoNothing();
}

export interface NewUser {
  fullName: string;
  email: string;
  phone: string | undefined;
  passwordHash: string;
  roles: Role[];
  termsVersion: string | null;
  grantedBy?: string | undefined;
  verified: boolean;
  now: Date;
}

export type PendingSignUp = Pick<NewUser, 'fullName' | 'phone' | 'passwordHash' | 'termsVersion' | 'now'>;

export interface LoginCandidate extends PublicUser {
  passwordHash: string;
  deactivatedAt: Date | null;
  emailVerifiedAt: Date | null;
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
    { fullName, email, phone, passwordHash, roles, termsVersion, grantedBy, verified, now }: NewUser,
    onCreated?: (tx: Transaction, user: PublicUser) => Promise<AfterCommit>,
  ): Promise<PublicUser> {
    const [user, afterCommit] = await this.db.transaction(async (tx) => {
      if (verified) await tx.delete(users).where(and(eq(users.email, email), isNull(users.emailVerifiedAt)));
      const [row] = await tx
        .insert(users)
        .values({ fullName, email, phone, passwordHash, emailVerifiedAt: verified ? now : null })
        .returning(userColumns);
      if (!row) throw new Error('User insert returned no row');
      await tx.insert(userRoles).values(roles.map((role) => ({ userId: row.id, role, grantedBy, grantedAt: now })));
      await acceptTerms(tx, row.id, termsVersion, now);
      const created = { ...row, roles: [...roles].sort() };
      return [created, await onCreated?.(tx, created)] as const;
    });
    runAfterCommit(afterCommit);
    return user;
  }

  async replacePending(
    tx: Transaction,
    userId: string,
    { fullName, phone, passwordHash, termsVersion, now }: PendingSignUp,
  ): Promise<boolean> {
    const replaced = await tx
      .update(users)
      .set({ fullName, phone: phone ?? null, passwordHash })
      .where(and(eq(users.id, userId), isNull(users.emailVerifiedAt)))
      .returning({ id: users.id });
    if (replaced.length === 0) return false;
    await acceptTerms(tx, userId, termsVersion, now);
    return true;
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
        emailVerifiedAt: users.emailVerifiedAt,
      })
      .from(users)
      .where(eq(users.email, email));
    return candidate;
  }

  async findProfile(id: string): Promise<Profile | undefined> {
    const [row] = await this.db
      .select({ ...publicUserColumns, birthDate: users.birthDate, passwordChangedAt: users.passwordChangedAt })
      .from(users)
      .where(eq(users.id, id));
    return row && { ...row, passwordChangedAt: isoOrNull(row.passwordChangedAt) };
  }

  async findPasswordHash(id: string): Promise<string | undefined> {
    const [user] = await this.db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, id));
    return user?.passwordHash;
  }

  async updateProfile(
    id: string,
    changes: { fullName?: string; phone?: string | null; birthDate?: string | null },
  ): Promise<void> {
    await this.db.update(users).set(changes).where(eq(users.id, id));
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

  async createSession(session: NewSession): Promise<string> {
    const [created] = await this.db
      .insert(sessions)
      .values({ ...session, lastUsedAt: session.createdAt })
      .returning({ id: sessions.id });
    if (!created) throw new Error('Session insert returned no row');
    return created.id;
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
          isVerified,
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
