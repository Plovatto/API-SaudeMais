import { and, eq, inArray, isNull } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { readSnapshot, type Database, type Transaction } from '../../database/pg-client.js';
import { attendanceTokens } from '../../database/schema/attendance-tokens.js';
import { bookings } from '../../database/schema/bookings.js';
import { examTypes, specialties, units } from '../../database/schema/catalog.js';
import { users } from '../../database/schema/users.js';
import type { Locale } from '../../lib/locale.js';
import { retryOnDeadlock } from '../../lib/pg-errors.js';
import { isoOrNull } from '../../lib/time.js';
import {
  actionsAt,
  confirmAttendance,
  lockSeen,
  type SeenBooking,
} from '../bookings/bookings.repository.js';
import { catalogName } from '../catalog/catalog.names.js';
import type { AttendancePreview } from './attendance.model.js';

const doctorUsers = alias(users, 'doctor_users');

export interface NewAttendanceToken {
  bookingId: string;
  tokenHash: string;
  expiresAt: Date;
}

export async function storeAttendanceTokens(
  db: Pick<Database, 'insert'>,
  tokens: NewAttendanceToken[],
  now: Date,
): Promise<void> {
  if (tokens.length === 0) return;
  await db.insert(attendanceTokens).values(tokens.map((token) => ({ ...token, createdAt: now })));
}

export async function discardAttendanceTokens(
  db: Pick<Database, 'delete'>,
  bookingIds: string[],
  createdAt: Date,
): Promise<void> {
  await db
    .delete(attendanceTokens)
    .where(and(inArray(attendanceTokens.bookingId, bookingIds), eq(attendanceTokens.createdAt, createdAt)));
}

export type AttendanceTarget = NonNullable<Awaited<ReturnType<AttendanceRepository['target']>>>;

export class AttendanceRepository {
  constructor(private readonly db: Database) {}

  transaction<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    return retryOnDeadlock(() => this.db.transaction(work));
  }

  async target(tokenHash: string, db: Pick<Database, 'select'> = this.db) {
    const [row] = await db
      .select({
        tokenId: attendanceTokens.id,
        bookingId: attendanceTokens.bookingId,
        expiresAt: attendanceTokens.expiresAt,
        usedAt: attendanceTokens.usedAt,
        patientId: bookings.patientId,
        status: bookings.status,
        startsAt: bookings.startsAt,
      })
      .from(attendanceTokens)
      .innerJoin(bookings, eq(bookings.id, attendanceTokens.bookingId))
      .where(eq(attendanceTokens.tokenHash, tokenHash));
    return row;
  }

  async markUsed(tx: Transaction, tokenId: string, now: Date): Promise<boolean> {
    const used = await tx
      .update(attendanceTokens)
      .set({ usedAt: now })
      .where(and(eq(attendanceTokens.id, tokenId), isNull(attendanceTokens.usedAt)))
      .returning({ id: attendanceTokens.id });
    return used.length > 0;
  }

  async confirm(tx: Transaction, patientId: string, seen: SeenBooking, now: Date): Promise<Date | undefined> {
    const booking = await lockSeen(tx, patientId, seen);
    if (!booking || booking.status !== 'confirmed' || booking.startsAt <= now) return undefined;
    if (booking.attendanceConfirmedAt) return booking.attendanceConfirmedAt;
    const [confirmed] = await confirmAttendance(tx, eq(bookings.id, booking.id), patientId, now);
    return confirmed ? now : undefined;
  }

  async isPatientOf(bookingId: string, patientId: string): Promise<boolean> {
    return (await this.db.$count(bookings, and(eq(bookings.id, bookingId), eq(bookings.patientId, patientId)))) > 0;
  }

  summary(bookingId: string, now: Date, locale: Locale): Promise<AttendancePreview | undefined> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select({
          kind: bookings.kind,
          status: bookings.status,
          startsAt: bookings.startsAt,
          endsAt: bookings.endsAt,
          rescheduleCount: bookings.rescheduleCount,
          attendanceConfirmedAt: bookings.attendanceConfirmedAt,
          arrivedAt: bookings.arrivedAt,
          doctor: { fullName: doctorUsers.fullName, specialty: catalogName('specialty', locale) },
          examType: { id: examTypes.id, name: catalogName('exam_type', locale) },
          unit: { name: catalogName('unit', locale), address: units.address },
        })
        .from(bookings)
        .innerJoin(units, eq(units.id, bookings.unitId))
        .leftJoin(doctorUsers, eq(doctorUsers.id, bookings.doctorId))
        .leftJoin(specialties, eq(specialties.id, bookings.specialtyId))
        .leftJoin(examTypes, eq(examTypes.id, bookings.examTypeId))
        .where(eq(bookings.id, bookingId));
      if (!row) return undefined;
      const { lateCancellation } = (await actionsAt(tx, now))(row);
      const { kind, startsAt, endsAt, doctor, examType, unit, attendanceConfirmedAt } = row;
      return {
        kind,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        doctor,
        examType: examType && { name: examType.name },
        unit,
        attendanceConfirmedAt: isoOrNull(attendanceConfirmedAt),
        lateCancellation,
      };
    }, readSnapshot);
  }
}
