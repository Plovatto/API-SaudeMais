import { isIP } from 'node:net';
import type { AfterCommit, Transaction } from '../../database/pg-client.js';
import type { Role } from '../../database/schema/users.js';
import { AppError, conflictError, invalidData, notFound, unprocessable, unprocessableField } from '../../lib/app-error.js';
import { unauthenticated } from '../../middleware/auth.js';
import type { ClientInfo } from '../../lib/client-ip.js';
import type { Clock } from '../../lib/clock.js';
import { withConstraintConflicts } from '../../lib/constraint-conflicts.js';
import { definedFields } from '../../lib/defined.js';
import { refuseExampleOwnAction, refuseExampleOwnProfile } from '../../lib/example-account.js';
import { isUniqueViolation } from '../../lib/pg-errors.js';
import { CLINIC_TIME_ZONE, DAY, HOUR, MINUTE, civilDateIn, civilYearsBefore } from '../../lib/time.js';
import type {
  ChangePasswordInput,
  LoginInput,
  LoginResponse,
  Profile,
  PublicUser,
  SessionView,
  UpdateProfileInput,
} from './user.model.js';
import {
  birthDateInFuture,
  birthDateTooOld,
  MAX_AGE_YEARS,
  cpfConflicts,
  cpfLocked,
  currentSession,
  emailConflicts,
  invalidCredentials,
  invalidCurrentPassword,
  sessionNotFound,
  userInactive,
} from './user.messages.js';
import { hashPassword, placeholderPasswordHash, verifyPassword } from './user.password.js';
import type { NewUser, PatientIdentity, UserRepository } from './user.repository.js';
import type { SessionCache } from './user.session-cache.js';
import { createSessionToken, hashToken, isWellFormedToken } from './user.token.js';

export const TERMS_VERSION = '2026-11-13';

export function birthDateProblem(birthDate: string, today: string) {
  if (birthDate > today) return birthDateInFuture;
  return birthDate < civilYearsBefore(today, MAX_AGE_YEARS) ? birthDateTooOld : undefined;
}

export const TOUCH_INTERVAL = 5 * MINUTE;

const invalidLogin = () => new AppError(401, invalidCredentials.code, invalidCredentials.message);

export interface SessionPolicy {
  idleHours: number;
  maxDays: number;
  maxSessionsPerUser: number;
}

const ownDetails = ['fullName', 'phone', 'birthDate', 'cpf', 'sex'] as const;

export interface AuthContext {
  sessionId: string;
  user: PublicUser;
}

export interface SeedAccount {
  fullName: string;
  email: string;
  password: string;
  roles: Role[];
  identity?: PatientIdentity;
}

class SeedAccountConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SeedAccountConflictError';
  }
}

export class UserService {
  constructor(
    private readonly repository: UserRepository,
    private readonly clock: Clock,
    private readonly policy: SessionPolicy,
    private readonly sessions: SessionCache,
  ) {}

  knownDevice(email: string, ip: string | undefined): Promise<boolean> {
    return email && ip && isIP(ip) ? this.repository.hasSessionFrom(email, ip, this.clock.now()) : Promise.resolve(false);
  }

  async createAccount(
    account: Omit<NewUser, 'now'>,
    onCreated: (tx: Transaction, user: PublicUser) => Promise<AfterCommit>,
  ): Promise<PublicUser> {
    return withConstraintConflicts(
      () => this.repository.createUser({ ...account, now: this.clock.now() }, onCreated),
      emailConflicts,
    );
  }

  async login({ email, password, remember }: LoginInput, client: ClientInfo): Promise<LoginResponse> {
    const candidate = await this.repository.findLoginCandidate(email);
    const lane = (await this.knownDevice(email, client.ip ?? undefined)) ? 'trusted' : 'public';
    const stored = candidate?.passwordHash ?? (await placeholderPasswordHash());
    const valid = await verifyPassword(password, stored, lane);
    if (!candidate || !valid || candidate.anonymizedAt) throw invalidLogin();
    if (candidate.deactivatedAt) throw new AppError(403, userInactive.code, userInactive.message);
    const { passwordHash, deactivatedAt: _deactivated, anonymizedAt: _anonymized, ...user } = candidate;
    return this.startSession(user, remember, client, passwordHash);
  }

  async startSession(
    user: PublicUser,
    remember: boolean,
    client: ClientInfo,
    verifiedPasswordHash?: string,
  ): Promise<LoginResponse> {
    const now = this.clock.now();
    const absoluteExpiresAt = new Date(now.getTime() + this.policy.maxDays * DAY);
    const expiresAt = remember ? absoluteExpiresAt : this.idleExpiry(now, absoluteExpiresAt);
    const { token, tokenHash } = createSessionToken();
    const sessionId = await this.repository.createSession(
      {
        userId: user.id,
        tokenHash,
        remember,
        userAgent: client.userAgent,
        ip: client.ip,
        createdAt: now,
        expiresAt,
        absoluteExpiresAt,
      },
      verifiedPasswordHash,
    );
    if (!sessionId) throw invalidLogin();
    this.sessions.invalidateSessions(
      await this.repository.pruneSessions(user.id, sessionId, now, this.policy.maxSessionsPerUser),
    );
    return { token, expiresAt: expiresAt.toISOString(), user };
  }

  async authenticate(token: string): Promise<AuthContext | null> {
    if (!isWellFormedToken(token)) return null;
    const now = this.clock.now();
    const tokenHash = hashToken(token);
    const session = await this.sessions.resolve(tokenHash, () => this.repository.findActiveSession(tokenHash, now));
    if (!session) return null;
    if (session.expiresAt <= now) {
      this.sessions.invalidate(tokenHash);
      return null;
    }
    if (now.getTime() - session.lastUsedAt.getTime() >= TOUCH_INTERVAL) {
      const expiresAt = session.remember ? session.absoluteExpiresAt : this.idleExpiry(now, session.absoluteExpiresAt);
      await this.repository.touchSession(session.id, now, expiresAt);
      Object.assign(session, { lastUsedAt: now, expiresAt });
    }
    return { sessionId: session.id, user: session.user };
  }

  async bootstrapAdmin(account: SeedAccount): Promise<boolean> {
    const now = this.clock.now();
    if (await this.repository.settleAdminBootstrap(now)) return false;
    await this.ensureAccount(account);
    await this.repository.markAdminBootstrapped(now);
    return true;
  }

  async ensureAccount({ fullName, email, password, roles, identity }: SeedAccount): Promise<boolean> {
    const now = this.clock.now();
    const existing = await this.repository.findLoginCandidate(email);
    if (existing) {
      const missing = roles.filter((role) => !existing.roles.includes(role));
      if (missing.length === 0) return false;
      if (existing.deactivatedAt || !(await verifyPassword(password, existing.passwordHash))) {
        throw new SeedAccountConflictError(`${email} belongs to an existing account whose password does not match`);
      }
      await this.repository.grantRoles(existing.id, missing, now);
      return false;
    }
    const passwordHash = await hashPassword(password);
    const account = { fullName, email, phone: undefined, passwordHash, roles, termsVersion: null, now };
    try {
      await this.repository.createUser({ ...account, identity });
      return true;
    } catch (error) {
      if (isUniqueViolation(error, 'users_cpf_key')) return this.createWithoutIdentity(account);
      if (!isUniqueViolation(error, 'users_email_key')) throw error;
      return false;
    }
  }

  private async createWithoutIdentity(account: NewUser): Promise<boolean> {
    try {
      await this.repository.createUser(account);
      return true;
    } catch (error) {
      if (!isUniqueViolation(error, 'users_email_key')) throw error;
      return false;
    }
  }

  async profile(userId: string): Promise<Profile> {
    const user = await this.repository.findProfile(userId);
    if (!user) throw unauthenticated();
    return user;
  }

  async updateProfile(
    userId: string,
    { fullName, phone, birthDate, cpf, sex, locale, localeChosen }: UpdateProfileInput,
  ): Promise<Profile> {
    const stored = await this.repository.findProfile(userId);
    if (!stored) throw unauthenticated();
    refuseExampleOwnProfile(stored, definedFields({ fullName, phone, birthDate, cpf, sex }), stored, ownDetails);
    const today = civilDateIn(CLINIC_TIME_ZONE, this.clock.now());
    const problem = birthDate === undefined ? undefined : birthDateProblem(birthDate, today);
    if (problem === birthDateInFuture) throw invalidData(problem);
    if (problem && stored.birthDate !== birthDate) throw invalidData(problem);
    const changes = definedFields({
      fullName,
      phone,
      birthDate,
      sex,
      locale,
      localeChosen: locale === undefined ? undefined : (localeChosen ?? false),
    });
    const saved = await withConstraintConflicts(() => this.repository.updateProfile(userId, changes, cpf), cpfConflicts);
    if (!saved && cpf !== undefined) throw conflictError(cpfLocked);
    this.sessions.invalidateUser(userId);
    return this.profile(userId);
  }

  async changePassword({ sessionId, user }: AuthContext, { currentPassword, password }: ChangePasswordInput) {
    refuseExampleOwnAction(user);
    await this.ensureCurrentPassword(user.id, currentPassword);
    await this.repository.replacePassword(user.id, await hashPassword(password, 'trusted'), sessionId, this.clock.now());
    this.sessions.invalidateUser(user.id);
  }

  async ensureCurrentPassword(userId: string, currentPassword: string): Promise<void> {
    const stored = await this.repository.findPasswordHash(userId);
    if (!stored || !(await verifyPassword(currentPassword, stored, 'trusted'))) {
      throw unprocessableField(invalidCurrentPassword);
    }
  }

  async listSessions({ sessionId, user }: AuthContext): Promise<SessionView[]> {
    const rows = await this.repository.listActiveSessions(user.id, this.clock.now());
    return rows.map((row) => ({
      id: row.id,
      current: row.id === sessionId,
      userAgent: row.userAgent,
      createdAt: row.createdAt.toISOString(),
      lastUsedAt: row.lastUsedAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
    }));
  }

  async logoutEverywhere({ user }: AuthContext): Promise<void> {
    refuseExampleOwnAction(user);
    await this.repository.deleteSessionsOf(user.id, null);
    this.sessions.invalidateUser(user.id);
  }

  async endSession({ sessionId, user }: AuthContext, id: string): Promise<void> {
    refuseExampleOwnAction(user);
    if (id === sessionId) throw unprocessable(currentSession.code, currentSession.message);
    if (!(await this.repository.deleteOwnSession(user.id, id))) {
      throw notFound(sessionNotFound);
    }
    this.sessions.invalidateSessions([id]);
  }

  async endOtherSessions({ sessionId, user }: AuthContext): Promise<void> {
    refuseExampleOwnAction(user);
    await this.repository.deleteSessionsOf(user.id, sessionId);
    this.sessions.invalidateUser(user.id);
  }

  async logout(sessionId: string): Promise<void> {
    await this.repository.deleteSession(sessionId);
    this.sessions.invalidateSessions([sessionId]);
  }

  private idleExpiry(now: Date, absoluteExpiresAt: Date): Date {
    return new Date(Math.min(now.getTime() + this.policy.idleHours * HOUR, absoluteExpiresAt.getTime()));
  }
}
