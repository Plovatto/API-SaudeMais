import { and, eq, gt, isNull } from 'drizzle-orm';
import { runAfterCommit, type AfterCommit, type Database, type Transaction } from '../../database/pg-client.js';
import type { Locale } from '../../database/schema/locales.js';
import { pendingSignUps, signUpMails, type SignUpMailKind } from '../../database/schema/sign-ups.js';
import { users, type Sex } from '../../database/schema/users.js';
import { EXAMPLE_ACCOUNT_ID } from '../../lib/example-account.js';
import { isUniqueViolation } from '../../lib/pg-errors.js';
import { withinSendLimits } from '../../lib/send-limits.js';
import { DAY, MINUTE } from '../../lib/time.js';
import type { PublicUser } from '../users/user.model.js';
import { insertAccount, lockEmail } from '../users/user.repository.js';

export const SIGN_UP_MAIL_LIMITS = { perAddressPerDay: 10, perNetworkPerDay: 2, minIntervalMs: MINUTE };

export interface SignUpRequest {
  email: string;
  fullName: string;
  phone: string | undefined;
  cpf: string;
  sex: Sex;
  birthDate: string;
  passwordHash: string;
  termsVersion: string;
  locale: Locale;
  tokenHash: string;
  network: string | null;
  now: Date;
  expiresAt: Date;
}

export type SignUpOutcome = { kind: 'confirmation' | 'none' } | { kind: 'notice'; locale: Locale | null };

interface SignUpMail {
  email: string;
  kind: SignUpMailKind;
  network: string | null;
}

const usable = (tokenHash: string, now: Date) =>
  and(eq(pendingSignUps.tokenHash, tokenHash), gt(pendingSignUps.expiresAt, now));

async function ownerOf(tx: Transaction, email: string): Promise<{ id: string; locale: Locale | null } | undefined> {
  const [owner] = await tx.select({ id: users.id, locale: users.locale }).from(users).where(eq(users.email, email));
  return owner;
}

async function cpfTaken(tx: Transaction, cpf: string): Promise<boolean> {
  const [owner] = await tx.select({ id: users.id }).from(users).where(eq(users.cpf, cpf));
  return owner !== undefined;
}

export class SignUpRepository {
  constructor(
    private readonly db: Database,
    private readonly limits: typeof SIGN_UP_MAIL_LIMITS,
  ) {}

  request({ email, network, now, ...pending }: SignUpRequest) {
    return this.db.transaction(async (tx): Promise<SignUpOutcome> => {
      await lockEmail(tx, email);
      const owner = await ownerOf(tx, email);
      if (owner) {
        return owner.id !== EXAMPLE_ACCOUNT_ID && (await this.reserveMail(tx, { email, kind: 'notice', network }, now))
          ? { kind: 'notice', locale: owner.locale }
          : { kind: 'none' };
      }
      if (!(await this.reserveMail(tx, { email, kind: 'confirmation', network }, now))) return { kind: 'none' };
      await tx.insert(pendingSignUps).values({ ...pending, email, createdAt: now });
      return { kind: 'confirmation' };
    });
  }

  async confirm(
    tokenHash: string,
    now: Date,
    onCreated: (tx: Transaction, user: PublicUser) => Promise<AfterCommit>,
  ): Promise<PublicUser | undefined> {
    const [user, afterCommit] = await this.createFromPending(tokenHash, now, onCreated);
    runAfterCommit(afterCommit);
    return user;
  }

  private async createFromPending(
    tokenHash: string,
    now: Date,
    onCreated: (tx: Transaction, user: PublicUser) => Promise<AfterCommit>,
  ): Promise<readonly [PublicUser | undefined, AfterCommit?]> {
    try {
      return await this.db.transaction(async (tx) => {
        const [found] = await tx.select({ email: pendingSignUps.email }).from(pendingSignUps).where(usable(tokenHash, now));
        if (!found) return [undefined] as const;
        await lockEmail(tx, found.email);
        const [pending] = await tx.select().from(pendingSignUps).where(usable(tokenHash, now)).for('update');
        if (!pending) return [undefined] as const;
        if ((await ownerOf(tx, pending.email)) || (await cpfTaken(tx, pending.cpf))) {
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
          locale: pending.locale,
          identity: { cpf: pending.cpf, sex: pending.sex, birthDate: pending.birthDate },
          now,
        });
        return [created, await onCreated(tx, created)] as const;
      });
    } catch (error) {
      if (isUniqueViolation(error, 'users_cpf_key')) return [undefined];
      throw error;
    }
  }

  private async reserveMail(tx: Transaction, mail: SignUpMail, now: Date): Promise<boolean> {
    const { email, kind, network } = mail;
    const toAddress = and(eq(signUpMails.email, email), eq(signUpMails.kind, kind));
    const fromNetwork = and(toAddress, network ? eq(signUpMails.network, network) : isNull(signUpMails.network));
    const sent = (scope: typeof toAddress) => ({ table: signUpMails, sentAt: signUpMails.sentAt, scope });
    const allowed =
      (await withinSendLimits(tx, sent(toAddress), now, {
        max: this.limits.perAddressPerDay,
        windowMs: DAY,
        minIntervalMs: this.limits.minIntervalMs,
      })) &&
      (await withinSendLimits(tx, sent(fromNetwork), now, {
        max: this.limits.perNetworkPerDay,
        windowMs: DAY,
        minIntervalMs: 0,
      }));
    if (allowed) await tx.insert(signUpMails).values({ ...mail, sentAt: now });
    return allowed;
  }
}
