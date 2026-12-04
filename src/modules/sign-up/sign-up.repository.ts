import { and, eq, gt, isNull, type SQL } from 'drizzle-orm';
import { runAfterCommit, type AfterCommit, type Database, type Transaction } from '../../database/pg-client.js';
import type { Locale } from '../../database/schema/locales.js';
import { pendingSignUps, signUpMails, type SignUpMailKind } from '../../database/schema/sign-ups.js';
import { users, type Sex } from '../../database/schema/users.js';
import { EXAMPLE_ACCOUNT_ID } from '../../lib/example-account.js';
import { isUniqueViolation } from '../../lib/pg-errors.js';
import { withinSendLimits, type SendLimits } from '../../lib/send-limits.js';
import { DAY, HOUR, MINUTE } from '../../lib/time.js';
import type { PublicUser } from '../users/user.model.js';
import { insertAccount, lockEmail, type NewUser } from '../users/user.repository.js';

export const SIGN_UP_MAIL_LIMITS = {
  perAddressPerDay: 10,
  perAddressPerNetworkPerDay: 2,
  minIntervalMs: MINUTE,
  perNetworkPerDay: 20,
  totalPerHour: 60,
  totalPerDay: 300,
};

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
  requestKeyHash: string;
  network: string | null;
  now: Date;
  expiresAt: Date;
}

export type SignUpOutcome = { kind: 'confirmation' | 'none' } | { kind: 'notice'; locale: Locale | null };

export interface Confirmation {
  tokenHash: string;
  requestKeyHash: string | undefined;
  now: Date;
  unusablePassword: () => Promise<string>;
  onCreated: (tx: Transaction, user: PublicUser, cpfHolderId: string | null) => Promise<AfterCommit>;
}

interface SignUpMail {
  email: string;
  kind: SignUpMailKind;
  network: string | null;
}

type PendingSignUp = typeof pendingSignUps.$inferSelect;
type AccountData = Omit<NewUser, 'now'>;

const usable = (tokenHash: string, now: Date) =>
  and(eq(pendingSignUps.tokenHash, tokenHash), gt(pendingSignUps.expiresAt, now));

const fromNetwork = (network: string | null) =>
  network ? eq(signUpMails.network, network) : isNull(signUpMails.network);

const delivered = eq(signUpMails.suppressed, false);

const sentMails = (scope: SQL | undefined) => ({ table: signUpMails, sentAt: signUpMails.sentAt, scope });

const capped = (max: number, windowMs = DAY): SendLimits => ({ max, windowMs, minIntervalMs: 0 });

async function ownerOf(tx: Transaction, email: string): Promise<{ id: string; locale: Locale | null } | undefined> {
  const [owner] = await tx.select({ id: users.id, locale: users.locale }).from(users).where(eq(users.email, email));
  return owner;
}

async function cpfHolder(tx: Transaction, cpf: string): Promise<string | undefined> {
  const [holder] = await tx.select({ id: users.id }).from(users).where(eq(users.cpf, cpf));
  return holder?.id;
}

async function ownRequest(
  tx: Transaction,
  email: string,
  requestKeyHash: string,
  now: Date,
): Promise<PendingSignUp | undefined> {
  const [own] = await tx
    .select()
    .from(pendingSignUps)
    .where(
      and(
        eq(pendingSignUps.email, email),
        eq(pendingSignUps.requestKeyHash, requestKeyHash),
        gt(pendingSignUps.expiresAt, now),
      ),
    )
    .limit(1);
  return own;
}

function requesterAccount(own: PendingSignUp, holdCpf: boolean): AccountData {
  return {
    fullName: own.fullName,
    email: own.email,
    phone: own.phone ?? undefined,
    passwordHash: own.passwordHash,
    roles: ['patient'],
    termsVersion: own.termsVersion,
    locale: own.locale,
    identity: { cpf: own.cpf, sex: own.sex, birthDate: own.birthDate },
    holdCpf,
  };
}

function linkHolderAccount(pending: PendingSignUp, passwordHash: string): AccountData {
  return {
    fullName: pending.fullName,
    email: pending.email,
    phone: undefined,
    passwordHash,
    roles: ['patient'],
    termsVersion: null,
    locale: pending.locale,
  };
}

export class SignUpRepository {
  constructor(
    private readonly db: Database,
    private readonly limits: typeof SIGN_UP_MAIL_LIMITS,
  ) {}

  request({ email, network, now, ...pending }: SignUpRequest) {
    return this.db.transaction(async (tx): Promise<SignUpOutcome> => {
      await lockEmail(tx, email);
      if (!(await this.withinRequesterLimits(tx, network, now))) return { kind: 'none' };
      const owner = await ownerOf(tx, email);
      if (owner) {
        return owner.id !== EXAMPLE_ACCOUNT_ID && (await this.reserveMail(tx, { email, kind: 'notice', network }, now))
          ? { kind: 'notice', locale: owner.locale }
          : { kind: 'none' };
      }
      const sent = await this.reserveMail(tx, { email, kind: 'confirmation', network }, now);
      await tx.insert(pendingSignUps).values({ ...pending, email, createdAt: now });
      return { kind: sent ? 'confirmation' : 'none' };
    });
  }

  async confirm(confirmation: Confirmation): Promise<PublicUser | undefined> {
    const [user, afterCommit] = await this.createFromPending(confirmation);
    runAfterCommit(afterCommit);
    return user;
  }

  private async createFromPending(
    { tokenHash, requestKeyHash, now, unusablePassword, onCreated }: Confirmation,
    retries = 1,
  ): Promise<readonly [PublicUser | undefined, AfterCommit?]> {
    try {
      return await this.db.transaction(async (tx) => {
        const [found] = await tx.select({ email: pendingSignUps.email }).from(pendingSignUps).where(usable(tokenHash, now));
        if (!found) return [undefined] as const;
        await lockEmail(tx, found.email);
        const [pending] = await tx.select().from(pendingSignUps).where(usable(tokenHash, now)).for('update');
        if (!pending) return [undefined] as const;
        if (await ownerOf(tx, pending.email)) {
          await tx.delete(pendingSignUps).where(eq(pendingSignUps.email, pending.email));
          return [undefined] as const;
        }
        const own = requestKeyHash ? await ownRequest(tx, pending.email, requestKeyHash, now) : undefined;
        const holderId = own ? await cpfHolder(tx, own.cpf) : undefined;
        const account = own
          ? requesterAccount(own, holderId !== undefined)
          : linkHolderAccount(pending, await unusablePassword());
        const created = await insertAccount(tx, { ...account, now });
        return [created, await onCreated(tx, created, holderId ?? null)] as const;
      });
    } catch (error) {
      if (retries > 0 && isUniqueViolation(error, 'users_cpf_key')) {
        return this.createFromPending({ tokenHash, requestKeyHash, now, unusablePassword, onCreated }, retries - 1);
      }
      throw error;
    }
  }

  private async withinRequesterLimits(tx: Transaction, network: string | null, now: Date): Promise<boolean> {
    return (
      (await withinSendLimits(tx, sentMails(fromNetwork(network)), now, capped(this.limits.perNetworkPerDay))) &&
      (await withinSendLimits(tx, sentMails(delivered), now, capped(this.limits.totalPerHour, HOUR))) &&
      (await withinSendLimits(tx, sentMails(delivered), now, capped(this.limits.totalPerDay)))
    );
  }

  private async reserveMail(tx: Transaction, mail: SignUpMail, now: Date): Promise<boolean> {
    const { email, kind, network } = mail;
    const toAddress = and(eq(signUpMails.email, email), eq(signUpMails.kind, kind), delivered);
    const allowed =
      (await withinSendLimits(tx, sentMails(toAddress), now, {
        max: this.limits.perAddressPerDay,
        windowMs: DAY,
        minIntervalMs: this.limits.minIntervalMs,
      })) &&
      (await withinSendLimits(
        tx,
        sentMails(and(toAddress, fromNetwork(network))),
        now,
        capped(this.limits.perAddressPerNetworkPerDay),
      ));
    await tx.insert(signUpMails).values({ ...mail, suppressed: !allowed, sentAt: now });
    return allowed;
  }
}
