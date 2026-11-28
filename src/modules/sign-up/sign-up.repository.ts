import { and, desc, eq, gt } from 'drizzle-orm';
import { runAfterCommit, type AfterCommit, type Database, type Transaction } from '../../database/pg-client.js';
import { pendingSignUps, signUpMails, type SignUpMailKind } from '../../database/schema/sign-ups.js';
import { users } from '../../database/schema/users.js';
import { EXAMPLE_ACCOUNT_ID } from '../../lib/example-account.js';
import { withinSendLimits } from '../../lib/send-limits.js';
import { DAY, MINUTE } from '../../lib/time.js';
import type { PublicUser } from '../users/user.model.js';
import { insertAccount, lockEmail } from '../users/user.repository.js';

export const SIGN_UP_MAIL_LIMITS = { perAddressPerDay: 3, minIntervalMs: MINUTE };

export interface SignUpRequest {
  email: string;
  fullName: string;
  phone: string | undefined;
  passwordHash: string;
  termsVersion: string;
  tokenHash: string;
  now: Date;
  expiresAt: Date;
}

export type SignUpOutcome = SignUpMailKind | 'none';

const usable = (tokenHash: string, now: Date) =>
  and(eq(pendingSignUps.tokenHash, tokenHash), gt(pendingSignUps.expiresAt, now));

async function ownerOf(tx: Transaction, email: string): Promise<string | undefined> {
  const [owner] = await tx.select({ id: users.id }).from(users).where(eq(users.email, email));
  return owner?.id;
}

export class SignUpRepository {
  constructor(
    private readonly db: Database,
    private readonly limits: typeof SIGN_UP_MAIL_LIMITS,
  ) {}

  request({ email, fullName, phone, passwordHash, termsVersion, tokenHash, now, expiresAt }: SignUpRequest) {
    return this.db.transaction(async (tx): Promise<SignUpOutcome> => {
      await lockEmail(tx, email);
      const owner = await ownerOf(tx, email);
      if (owner) {
        return owner !== EXAMPLE_ACCOUNT_ID && (await this.reserveMail(tx, email, 'notice', now)) ? 'notice' : 'none';
      }
      if (!(await this.reserveMail(tx, email, 'confirmation', now))) return 'none';
      await tx
        .insert(pendingSignUps)
        .values({ email, fullName, phone, passwordHash, termsVersion, tokenHash, createdAt: now, expiresAt });
      return 'confirmation';
    });
  }

  refresh(email: string, tokenHash: string, now: Date, expiresAt: Date): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      await lockEmail(tx, email);
      if (await ownerOf(tx, email)) return false;
      const [latest] = await tx
        .select({ id: pendingSignUps.id })
        .from(pendingSignUps)
        .where(eq(pendingSignUps.email, email))
        .orderBy(desc(pendingSignUps.createdAt))
        .limit(1);
      if (!latest || !(await this.reserveMail(tx, email, 'confirmation', now))) return false;
      await tx.update(pendingSignUps).set({ tokenHash, expiresAt }).where(eq(pendingSignUps.id, latest.id));
      return true;
    });
  }

  async confirm(
    tokenHash: string,
    now: Date,
    onCreated: (tx: Transaction, user: PublicUser) => Promise<AfterCommit>,
  ): Promise<PublicUser | undefined> {
    const [user, afterCommit] = await this.db.transaction(async (tx) => {
      const [found] = await tx.select({ email: pendingSignUps.email }).from(pendingSignUps).where(usable(tokenHash, now));
      if (!found) return [undefined] as const;
      await lockEmail(tx, found.email);
      const [pending] = await tx.select().from(pendingSignUps).where(usable(tokenHash, now)).for('update');
      if (!pending) return [undefined] as const;
      if (await ownerOf(tx, pending.email)) {
        await tx.delete(pendingSignUps).where(eq(pendingSignUps.email, pending.email));
        return [undefined] as const;
      }
      const created = await insertAccount(tx, {
        fullName: pending.fullName,
        email: pending.email,
        phone: pending.phone ?? undefined,
        passwordHash: pending.passwordHash,
        roles: ['patient'],
        termsVersion: pending.termsVersion,
        now,
      });
      return [created, await onCreated(tx, created)] as const;
    });
    runAfterCommit(afterCommit);
    return user;
  }

  private async reserveMail(tx: Transaction, email: string, kind: SignUpMailKind, now: Date): Promise<boolean> {
    const allowed = await withinSendLimits(
      tx,
      { table: signUpMails, sentAt: signUpMails.sentAt, scope: and(eq(signUpMails.email, email), eq(signUpMails.kind, kind)) },
      now,
      { max: this.limits.perAddressPerDay, windowMs: DAY, minIntervalMs: this.limits.minIntervalMs },
    );
    if (allowed) await tx.insert(signUpMails).values({ email, kind, sentAt: now });
    return allowed;
  }
}
