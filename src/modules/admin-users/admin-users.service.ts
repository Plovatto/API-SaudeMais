import { runAfterCommit, type AfterCommit, type Transaction } from '../../database/pg-client.js';
import type { AuditAction } from '../../database/schema/audit-logs.js';
import type { Role } from '../../database/schema/users.js';
import { conflictError, notFound, unprocessableField, type FieldConflict } from '../../lib/app-error.js';
import { withConstraintConflicts } from '../../lib/constraint-conflicts.js';
import { maskCpf, maskedCpfOrNull } from '../../lib/cpf.js';
import { definedFields } from '../../lib/defined.js';
import { refuseExampleEscalation } from '../../lib/example-account.js';
import type { Actor, AuditEntry } from '../../lib/audit.js';
import type { Clock } from '../../lib/clock.js';
import { currentLocale } from '../../lib/locale-context.js';
import { forbidden } from '../../middleware/auth.js';
import type { BookingSide } from '../bookings/bookings.repository.js';
import type { DoctorProfileRow, DoctorSpecialtyInput } from '../doctors/doctor-specialties.js';
import type { BookingsService } from '../bookings/bookings.service.js';
import type { PasswordResetService } from '../password-reset/password-reset.service.js';
import { unusablePasswordHash } from '../users/user.password.js';
import type { UserService } from '../users/user.service.js';
import type { SessionCache } from '../users/user.session-cache.js';
import { otherActiveAdmins } from '../users/user.repository.js';
import {
  adminConflicts,
  doctorProfileNotFound,
  inDoctorProfile,
  specialtyLimit,
  unavailable,
  userNotFound,
} from './admin-users.messages.js';
import type {
  AdminUserDetail,
  CreateUserInput,
  DeactivationImpact,
  DoctorProfileInput,
  UpdateDoctorProfileInput,
  UpdateUserInput,
  UsersQuery,
} from './admin-users.model.js';
import type { AdminUserRepository, LockedUser } from './admin-users.repository.js';

const normalized = ({ specialtyId, rqe }: DoctorProfileInput['specialties'][number]): DoctorSpecialtyInput => ({
  specialtyId: specialtyId.toLowerCase(),
  rqe: rqe ?? null,
});

const placeOf = (profile: DoctorProfileInput | undefined) =>
  profile && { specialtyIds: profile.specialties.map(({ specialtyId }) => specialtyId), unitId: profile.unitId };

function active(user: LockedUser): LockedUser {
  if (user.deactivatedAt) throw conflictError(adminConflicts.inactive);
  return user;
}

const sameField = (conflict: FieldConflict) => conflict;

export class AdminUserService {
  constructor(
    private readonly repository: AdminUserRepository,
    private readonly passwordReset: PasswordResetService,
    private readonly bookings: BookingsService,
    private readonly sessions: SessionCache,
    private readonly clock: Clock,
    private readonly accounts: UserService,
  ) {}

  page(query: UsersQuery) {
    return this.repository.page(query);
  }

  async create(
    actor: Actor,
    { fullName, email, phone, role, doctorProfile }: CreateUserInput,
  ): Promise<AdminUserDetail> {
    refuseExampleEscalation(actor.actorId);
    const passwordHash = await unusablePasswordHash();
    const roles = [...new Set<Role>(['patient', role])];
    const user = await withConstraintConflicts(
      () =>
        this.accounts.createAccount(
          { fullName, email, phone, passwordHash, roles, termsVersion: null, grantedBy: actor.actorId },
          async (tx, created) => {
            if (!(await this.repository.isActiveAdmin(tx, actor.actorId))) throw forbidden();
            if (doctorProfile) await this.saveDoctorProfile(tx, created.id, doctorProfile, inDoctorProfile);
            const metadata = { role, ...definedFields({ ...placeOf(doctorProfile) }) };
            await this.repository.audit(
              { ...actor, action: 'user.created', entityType: 'user', entityId: created.id, metadata },
              tx,
            );
            return this.passwordReset.issueWelcome(tx, created, actor.actorId, currentLocale());
          },
        ),
      { doctor_profiles_registry_key: inDoctorProfile(adminConflicts.registryTaken) },
    );
    return this.detail(user.id);
  }

  async detail(id: string): Promise<AdminUserDetail> {
    return (await this.repository.detail(id, currentLocale())) ?? Promise.reject(notFound(userNotFound));
  }

  async impact(id: string): Promise<DeactivationImpact> {
    await this.detail(id);
    return this.repository.futureBookingCounts(id, this.clock.now());
  }

  update(actor: Actor, id: string, { fullName, phone, cpf }: UpdateUserInput) {
    if (cpf !== undefined) refuseExampleEscalation(actor.actorId);
    return this.change(actor, id, 'user.updated', async (tx, user) => {
      const corrected = cpf !== undefined && cpf !== user.cpf ? cpf : undefined;
      const changes = definedFields({ fullName, phone, cpf: corrected });
      const fields = Object.keys(changes);
      if (fields.length === 0) return undefined;
      await this.repository.updateUser(tx, id, changes);
      return {
        fields,
        ...(corrected !== undefined && { cpf: { from: maskedCpfOrNull(user.cpf), to: maskCpf(corrected) } }),
      };
    });
  }

  deactivate(actor: Actor, id: string) {
    return this.change(
      actor,
      id,
      'user.deactivated',
      async (tx, user, defer) => {
        if (id === actor.actorId) throw conflictError(adminConflicts.selfOrLastAdmin);
        if (user.deactivatedAt) return undefined;
        if (user.roles.some((role) => role !== 'patient')) refuseExampleEscalation(actor.actorId);
        await this.ensureAnotherAdmin(tx, user);
        defer(await this.cancelBookings(tx, user, ['patient', 'doctor'], actor));
        await this.repository.setDeactivated(tx, id, this.clock.now());
        return {};
      },
      true,
    );
  }

  reactivate(actor: Actor, id: string) {
    return this.change(actor, id, 'user.reactivated', async (tx, user) => {
      if (!user.deactivatedAt) return undefined;
      if (user.roles.some((role) => role !== 'patient')) refuseExampleEscalation(actor.actorId);
      await this.repository.setDeactivated(tx, id, null);
      return {};
    });
  }

  async sendPasswordReset(actor: Actor, id: string): Promise<void> {
    const user = await this.detail(id);
    if (user.anonymizedAt) throw conflictError(adminConflicts.anonymized);
    if (user.deactivatedAt) throw conflictError(adminConflicts.inactive);
    if (!(await this.repository.isActiveAdmin(this.repository.reader, actor.actorId))) throw forbidden();
    const audit: AuditEntry = { ...actor, action: 'user.password_reset_sent', entityType: 'user', entityId: id };
    if (!(await this.passwordReset.sendLink(user, actor.actorId, audit, currentLocale())))
      throw conflictError(adminConflicts.resetNotSent);
  }

  grantAdmin(actor: Actor, id: string) {
    refuseExampleEscalation(actor.actorId);
    return this.change(actor, id, 'user.role_granted', async (tx, user) => {
      active(user);
      if (user.roles.includes('admin')) return undefined;
      await this.repository.grantRole(tx, id, 'admin', actor.actorId, this.clock.now());
      return { role: 'admin' };
    });
  }

  revokeAdmin(actor: Actor, id: string) {
    return this.change(
      actor,
      id,
      'user.role_revoked',
      async (tx, user) => {
        if (id === actor.actorId) throw conflictError(adminConflicts.selfOrLastAdmin);
        if (!user.roles.includes('admin')) return undefined;
        refuseExampleEscalation(actor.actorId);
        await this.ensureAnotherAdmin(tx, user);
        await this.repository.revokeRole(tx, id, 'admin');
        return { role: 'admin' };
      },
      true,
    );
  }

  createDoctorProfile(actor: Actor, id: string, input: DoctorProfileInput) {
    refuseExampleEscalation(actor.actorId);
    return this.change(actor, id, 'doctor_profile.created', async (tx, user) => {
      active(user);
      if (user.roles.includes('doctor')) throw conflictError(adminConflicts.profileExists);
      await this.saveDoctorProfile(tx, id, input);
      await this.repository.grantRole(tx, id, 'doctor', actor.actorId, this.clock.now());
      return placeOf(input);
    });
  }

  updateDoctorProfile(actor: Actor, id: string, input: UpdateDoctorProfileInput) {
    refuseExampleEscalation(actor.actorId);
    return this.change(actor, id, 'doctor_profile.updated', async (tx, user) => {
      if (!user.roles.includes('doctor')) throw notFound(doctorProfileNotFound);
      const defined = definedFields(input);
      const { specialties, ...changes } = defined;
      if (changes.unitId) await this.ensureUnitAvailable(tx, changes.unitId);
      const row = await this.repository.profileRow(tx, id, true);
      if (!row) throw notFound(doctorProfileNotFound);
      const { specialtyIds, ...current } = row;
      const list = specialties?.map(normalized);
      const council = list ? await this.councilOf(tx, list, specialtyIds) : current.council;
      const profile: DoctorProfileRow = { ...current, ...changes, council };
      if (profile.unitId !== current.unitId && (await this.hasFutureAppointments(tx, id)))
        throw conflictError(adminConflicts.futureAppointments);
      const removed = list ? specialtyIds.filter((kept) => !list.some((item) => item.specialtyId === kept)) : [];
      if (removed.length > 0 && (await this.repository.hasFutureAppointmentsIn(tx, id, removed, this.clock.now())))
        throw conflictError(adminConflicts.specialtyInUse);
      if (list) await this.repository.saveProfile(tx, id, profile, list);
      else await this.repository.updateProfile(tx, id, profile);
      return { fields: Object.keys(defined) };
    });
  }

  deleteDoctorProfile(actor: Actor, id: string) {
    refuseExampleEscalation(actor.actorId);
    return this.change(actor, id, 'doctor_profile.deleted', async (tx, user, defer) => {
      if (!user.roles.includes('doctor')) throw notFound(doctorProfileNotFound);
      defer(await this.cancelBookings(tx, user, ['doctor'], actor));
      await this.repository.revokeRole(tx, id, 'doctor');
      return {};
    });
  }

  private async change(
    actor: Actor,
    id: string,
    action: AuditAction,
    work: (
      tx: Transaction,
      user: LockedUser,
      defer: (afterCommit: AfterCommit) => void,
    ) => Promise<Record<string, unknown> | undefined>,
    adminSet = false,
  ): Promise<AdminUserDetail> {
    const afterCommits: AfterCommit[] = [];
    const applied = await withConstraintConflicts(
      () =>
        this.repository.mutate(
          id,
          async (tx, user) => {
            if (!(await this.repository.isActiveAdmin(tx, actor.actorId))) throw forbidden();
            if (user.anonymizedAt) throw conflictError(adminConflicts.anonymized);
            const metadata = await work(tx, user, (afterCommit) => afterCommits.push(afterCommit));
            if (metadata)
              await this.repository.audit({ ...actor, action, entityType: 'user', entityId: id, metadata }, tx);
            return true;
          },
          adminSet,
        ),
      { doctor_profiles_registry_key: adminConflicts.registryTaken, users_cpf_key: adminConflicts.cpfTaken },
    );
    if (!applied) throw notFound(userNotFound);
    this.sessions.invalidateUser(id);
    afterCommits.forEach(runAfterCommit);
    return this.detail(id);
  }

  private async ensureAnotherAdmin(tx: Transaction, user: LockedUser): Promise<void> {
    if (user.roles.includes('admin') && (await otherActiveAdmins(tx, user.id)) === 0) {
      throw conflictError(adminConflicts.selfOrLastAdmin);
    }
  }

  private async saveDoctorProfile(
    tx: Transaction,
    id: string,
    input: DoctorProfileInput,
    at = sameField,
  ): Promise<void> {
    const { specialties, ...place } = input;
    const list = specialties.map(normalized);
    const council = await this.councilOf(tx, list, [], at);
    await this.ensureUnitAvailable(tx, input.unitId, at);
    await this.repository.saveProfile(tx, id, { ...place, council }, list);
  }

  private async councilOf(
    tx: Transaction,
    list: DoctorSpecialtyInput[],
    current: string[],
    at = sameField,
  ): Promise<string> {
    const ids = list.map(({ specialtyId }) => specialtyId);
    const found = new Map((await this.repository.lockSpecialties(tx, ids)).map((row) => [row.id, row]));
    const added = ids.filter((specialtyId) => !current.includes(specialtyId));
    if (ids.some((specialtyId) => !found.has(specialtyId)) || added.some((specialtyId) => !found.get(specialtyId)?.isActive))
      throw unprocessableField(at(unavailable.specialty));
    const councils = new Set([...found.values()].map(({ council }) => council));
    const [council] = councils;
    if (councils.size !== 1 || !council) throw unprocessableField(at(unavailable.council));
    if (added.length > 0) {
      const limit = await this.repository.specialtyLimit(tx);
      if (ids.length > limit) throw unprocessableField(at(specialtyLimit(limit)));
    }
    return council;
  }

  private async ensureUnitAvailable(tx: Transaction, unitId: string, at = sameField): Promise<void> {
    if (!(await this.repository.unitIsActive(tx, unitId))) throw unprocessableField(at(unavailable.unit));
  }

  private async cancelBookings(tx: Transaction, user: LockedUser, sides: BookingSide[], actor: Actor) {
    if (user.roles.includes('doctor')) await this.repository.profileRow(tx, user.id, true);
    return this.bookings.cancelForAccount(tx, user.id, sides, { role: 'admin', userId: actor.actorId });
  }

  private async hasFutureAppointments(tx: Transaction, id: string): Promise<boolean> {
    return (await this.repository.futureBookingCounts(id, this.clock.now(), tx)).futureAppointmentsAsDoctor > 0;
  }
}
