import { and, eq, gt, gte, inArray, isNull, sql } from 'drizzle-orm';
import { runAfterCommit, type AfterCommit, type Database, type Transaction } from '../../database/pg-client.js';
import { passwordResetTokens, type ResetTokenPurpose } from '../../database/schema/password-reset-tokens.js';
import { users } from '../../database/schema/users.js';
import { recordAudit, type AuditEntry } from '../../lib/audit.js';
import { HOUR } from '../../lib/time.js';
import type { PublicUser } from '../users/user.model.js';
import { applyNewPassword, markVerified, publicUserColumns } from '../users/user.repository.js';

const LOCK_NAMESPACE = 727_002;

interface ResetLimits {
  perUserPerHour: number;
  minIntervalMs: number;
}

interface NewResetToken {
  userId: string;
  requestedBy: string | null;
  tokenHash: string;
  now: Date;
  expiresAt: Date;
  purpose?: ResetTokenPurpose | undefined;
  audit?: AuditEntry | undefined;
  before?: ((tx: Transaction) => Promise<boolean>) | undefined;
}

const passwordPurposes: ResetTokenPurpose[] = ['reset', 'welcome'];

const open = and(isNull(passwordResetTokens.usedAt), isNull(passwordResetTokens.revokedAt));

export class PasswordResetRepository {
  constructor(
    private readonly db: Database,
    private readonly limits: ResetLimits,
  ) {}

  issue({ userId, requestedBy, tokenHash, now, expiresAt, purpose, audit, before }: NewResetToken): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(${LOCK_NAMESPACE}, hashtext(${userId}))`);
      const recentSince = new Date(now.getTime() - this.limits.minIntervalMs);
      const hourSince = new Date(now.getTime() - HOUR);
      const since = new Date(Math.min(recentSince.getTime(), hourSince.getTime()));
      const [counts] = await tx
        .select({
          lastHour: sql<number>`count(*) filter (where ${passwordResetTokens.createdAt} >= ${hourSince})::int`,
          recent: sql<number>`count(*) filter (where ${passwordResetTokens.createdAt} > ${recentSince})::int`,
        })
        .from(passwordResetTokens)
        .where(and(eq(passwordResetTokens.userId, userId), gte(passwordResetTokens.createdAt, since)));
      if (!counts || counts.lastHour >= this.limits.perUserPerHour || counts.recent > 0) return false;
      if (before && !(await before(tx))) return false;
      await tx
        .update(passwordResetTokens)
        .set({ revokedAt: now })
        .where(and(eq(passwordResetTokens.userId, userId), open));
      await this.store(tx, { userId, requestedBy, tokenHash, now, expiresAt, purpose });
      if (audit) await recordAudit(tx, audit);
      return true;
    });
  }

  async store(
    db: Pick<Database, 'insert'>,
    {
      userId,
      requestedBy,
      tokenHash,
      now,
      expiresAt,
      purpose,
    }: Omit<NewResetToken, 'audit' | 'before'>,
  ): Promise<void> {
    await db
      .insert(passwordResetTokens)
      .values({ userId, requestedBy, tokenHash, purpose, createdAt: now, expiresAt, sentAt: now });
  }

  async isUsable(tokenHash: string, now: Date): Promise<boolean> {
    const count = await this.db.$count(passwordResetTokens, usable(tokenHash, passwordPurposes, now));
    return count > 0;
  }

  consume(tokenHash: string, passwordHash: string, now: Date): Promise<string | undefined> {
    return this.db.transaction(async (tx) => {
      const user = await claim(tx, tokenHash, passwordPurposes, now);
      if (!user) return undefined;
      await applyNewPassword(tx, user.id, passwordHash, null, now);
      await markVerified(tx, user.id, now);
      return user.id;
    });
  }

  async verify(
    tokenHash: string,
    now: Date,
    onVerified: (tx: Transaction, user: PublicUser) => Promise<AfterCommit>,
  ): Promise<PublicUser | undefined> {
    const [user, afterCommit] = await this.db.transaction(async (tx) => {
      const claimed = await claim(tx, tokenHash, ['verify'], now);
      if (!claimed || !(await markVerified(tx, claimed.id, now))) return [claimed] as const;
      return [claimed, await onVerified(tx, claimed)] as const;
    });
    runAfterCommit(afterCommit);
    return user;
  }
}

function usable(tokenHash: string, purposes: ResetTokenPurpose[], now: Date) {
  return and(
    eq(passwordResetTokens.tokenHash, tokenHash),
    inArray(passwordResetTokens.purpose, purposes),
    open,
    gt(passwordResetTokens.expiresAt, now),
  );
}

async function claim(
  tx: Transaction,
  tokenHash: string,
  purposes: ResetTokenPurpose[],
  now: Date,
): Promise<PublicUser | undefined> {
  const [token] = await tx
    .update(passwordResetTokens)
    .set({ usedAt: now })
    .where(usable(tokenHash, purposes, now))
    .returning({ userId: passwordResetTokens.userId });
  if (!token) return undefined;
  const [user] = await tx
    .select(publicUserColumns)
    .from(users)
    .where(and(eq(users.id, token.userId), isNull(users.deactivatedAt)))
    .for('no key update');
  return user;
}
