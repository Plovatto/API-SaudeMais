import { runAfterCommit, type Transaction } from '../../database/pg-client.js';
import { AppError, conflictError, notFound } from '../../lib/app-error.js';
import type { Clock } from '../../lib/clock.js';
import { currentLocale } from '../../lib/locale-context.js';
import type { CancelReason } from '../bookings/bookings.repository.js';
import type { BookingsService } from '../bookings/bookings.service.js';
import { detectSourceLocale } from '../content-translations/content-translations.free-text.js';
import { hashToken } from '../users/user.token.js';
import {
  attendanceLinkExpired,
  attendanceNotConfirmable,
  bookingNotFound,
  invalidAttendanceToken,
} from './attendance.messages.js';
import type {
  AttendanceCancelInput,
  AttendancePreview,
  AttendanceTokenInput,
  ConfirmOwnAttendanceInput,
  OwnAttendance,
} from './attendance.model.js';
import type { AttendanceRepository, AttendanceTarget } from './attendance.repository.js';

function invalidToken(): AppError {
  return new AppError(400, 'INVALID_ATTENDANCE_TOKEN', invalidAttendanceToken, { token: invalidAttendanceToken });
}

function usable(target: AttendanceTarget | undefined, now: Date): AttendanceTarget {
  if (!target) throw invalidToken();
  const { usedAt, expiresAt, startsAt, status } = target;
  const open = usedAt === null && expiresAt > now && startsAt.getTime() === expiresAt.getTime();
  if (!open || status !== 'confirmed') throw conflictError(attendanceLinkExpired);
  return target;
}

const seenOf = ({ bookingId, expiresAt }: AttendanceTarget) => ({ id: bookingId, startsAt: expiresAt });

export class AttendanceService {
  constructor(
    private readonly repository: AttendanceRepository,
    private readonly bookings: BookingsService,
    private readonly clock: Clock,
  ) {}

  async preview({ token }: AttendanceTokenInput): Promise<AttendancePreview> {
    const target = usable(await this.repository.target(hashToken(token)), this.clock.now());
    return this.summary(target.bookingId);
  }

  async confirm({ token }: AttendanceTokenInput): Promise<AttendancePreview> {
    const bookingId = await this.repository.transaction(async (tx) => {
      const now = this.clock.now();
      const target = usable(await this.repository.target(hashToken(token), tx), now);
      const confirmed = await this.repository.confirm(tx, target.patientId, seenOf(target), now);
      if (!confirmed) throw conflictError(attendanceLinkExpired);
      return target.bookingId;
    });
    return this.summary(bookingId);
  }

  async cancel({ token, reason }: AttendanceCancelInput): Promise<void> {
    const reasonLocale = await detectSourceLocale(reason);
    const afterCommit = await this.repository.transaction(async (tx) => {
      const now = this.clock.now();
      const target = usable(await this.repository.target(hashToken(token), tx), now);
      if (!(await this.repository.markUsed(tx, target.tokenId, now))) throw conflictError(attendanceLinkExpired);
      return this.cancelTarget(tx, target, reason && reasonLocale ? { text: reason, locale: reasonLocale } : null);
    });
    runAfterCommit(afterCommit);
  }

  async confirmOwn(id: string, patientId: string, { startsAt }: ConfirmOwnAttendanceInput): Promise<OwnAttendance> {
    if (!(await this.repository.isPatientOf(id, patientId))) throw notFound(bookingNotFound);
    const confirmed = await this.repository.transaction((tx) =>
      this.repository.confirm(tx, patientId, { id, startsAt: new Date(startsAt) }, this.clock.now()),
    );
    if (!confirmed) throw conflictError(attendanceNotConfirmable);
    return { attendanceConfirmedAt: confirmed.toISOString() };
  }

  private async cancelTarget(
    tx: Transaction,
    target: AttendanceTarget,
    reason: CancelReason | null,
  ) {
    const canceller = { role: 'patient' as const, userId: target.patientId, reason };
    const afterCommit = await this.bookings.cancelSeen(tx, seenOf(target), canceller);
    if (!afterCommit) throw conflictError(attendanceLinkExpired);
    return afterCommit;
  }

  private async summary(bookingId: string): Promise<AttendancePreview> {
    const summary = await this.repository.summary(bookingId, this.clock.now(), currentLocale());
    if (!summary) throw conflictError(attendanceLinkExpired);
    return summary;
  }
}
