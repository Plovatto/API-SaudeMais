import { asc, eq, ne, sql } from 'drizzle-orm';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  auditLogs,
  bookingEvents,
  bookings,
  notifications,
  passwordResetTokens,
  settings,
  users,
  type BookingStatus,
} from '@/database/schema/index.js';
import { doctorNamed, setupClinic, type Clinic } from './support/doctors.js';
import { insertExam, offerOf } from './support/exams.js';
import { as, HOUR, registration, START } from './support/users.js';

const MINUTE = 60_000;
const DAY = 24 * HOUR;
const NOTHING_PURGED = { sessions: 0, resetTokens: 0, notifications: 0, auditLogs: 0, unverifiedAccounts: 0 };

let context: Clinic;

beforeEach(async () => {
  context = await setupClinic();
}, 60_000);

const run = () => context.modules.maintenance.run();
const later = (ms: number) => new Date(context.clock.now().getTime() + ms);

async function userId(email: string): Promise<string> {
  const [row] = await context.db.select({ id: users.id }).from(users).where(eq(users.email, email));
  if (!row) throw new Error(`${email} does not exist`);
  return row.id;
}

async function appointment(patientId: string, status: BookingStatus, startsAt: Date): Promise<string> {
  const carlos = await doctorNamed(context, 'Dr. Carlos Mendes');
  const [row] = await context.db
    .insert(bookings)
    .values({
      kind: 'appointment',
      patientId,
      unitId: carlos.unit.id,
      doctorId: carlos.id,
      specialtyId: carlos.specialty.id,
      visitType: 'routine',
      startsAt,
      endsAt: new Date(startsAt.getTime() + 30 * MINUTE),
      status,
    })
    .returning({ id: bookings.id });
  return row?.id ?? '';
}

async function exam(patientId: string, startsAt: Date): Promise<string> {
  const offer = await offerOf(context, 'Unidade Central', 'hemograma');
  return (await insertExam(context, { patientId, ...offer, startsAt })).id;
}

async function statusOf(id: string) {
  const [row] = await context.db.select({ status: bookings.status }).from(bookings).where(eq(bookings.id, id));
  return row?.status;
}

const lastEvent = async (id: string) =>
  (
    await context.db
      .select({
        eventType: bookingEvents.eventType,
        actorType: bookingEvents.actorType,
        actorUserId: bookingEvents.actorUserId,
        fromStatus: bookingEvents.fromStatus,
        toStatus: bookingEvents.toStatus,
      })
      .from(bookingEvents)
      .where(eq(bookingEvents.bookingId, id))
      .orderBy(asc(bookingEvents.createdAt))
  ).at(-1);

describe('maintenance', () => {
  it('expires pending requests once their time comes and notifies the patient once', async () => {
    const patientId = await userId(registration().email);
    const due = await appointment(patientId, 'pending', later(HOUR));
    const upcoming = await appointment(patientId, 'pending', later(2 * HOUR));
    const unread = async () =>
      (
        await request(context.app)
          .get('/api/notifications/unread-count')
          .query({ role: 'patient' })
          .set(as(context.patient))
          .expect(200)
      ).body as { count: number };
    expect(await unread()).toEqual({ count: 0 });

    context.clock.advance(HOUR - 1);
    expect(await run()).toMatchObject({ expired: 0 });
    context.clock.advance(1);
    expect(await run()).toMatchObject({ expired: 1 });
    expect(await run()).toMatchObject({ expired: 0 });

    expect([await statusOf(due), await statusOf(upcoming)]).toEqual(['expired', 'pending']);
    expect(await lastEvent(due)).toEqual({
      eventType: 'expired',
      actorType: 'system',
      actorUserId: null,
      fromStatus: 'pending',
      toStatus: 'expired',
    });
    const sent = await context.db
      .select({
        userId: notifications.userId,
        audienceRole: notifications.audienceRole,
        type: notifications.type,
        bookingId: notifications.bookingId,
        params: notifications.params,
      })
      .from(notifications);
    expect(sent).toEqual([
      {
        userId: patientId,
        audienceRole: 'patient',
        type: 'appointment_expired',
        bookingId: due,
        params: { startsAt: new Date(START.getTime() + HOUR).toISOString() },
      },
    ]);
    expect(await unread()).toEqual({ count: 1 });
  });

  it('completes confirmed exams once they end', async () => {
    const id = await exam(await userId(registration().email), later(HOUR));

    context.clock.advance(HOUR + 10 * MINUTE - 1);
    expect(await run()).toMatchObject({ examsCompleted: 0 });
    context.clock.advance(1);
    expect(await run()).toMatchObject({ examsCompleted: 1 });
    expect(await run()).toMatchObject({ examsCompleted: 0 });

    expect(await statusOf(id)).toBe('completed');
    expect(await lastEvent(id)).toMatchObject({ eventType: 'completed', actorType: 'system', actorUserId: null });
  });

  it('completes confirmed appointments 72 hours after they started without a record', async () => {
    const id = await appointment(await userId(registration().email), 'confirmed', later(HOUR));

    context.clock.advance(HOUR + 72 * HOUR - 1);
    expect(await run()).toMatchObject({ appointmentsCompleted: 0 });
    context.clock.advance(1);
    expect(await run()).toMatchObject({ appointmentsCompleted: 1 });
    expect(await run()).toMatchObject({ appointmentsCompleted: 0 });

    expect(await statusOf(id)).toBe('completed');
    expect(await lastEvent(id)).toEqual({
      eventType: 'completed',
      actorType: 'system',
      actorUserId: null,
      fromStatus: 'confirmed',
      toStatus: 'completed',
    });
  });

  it('completes stale appointments after the hours configured in the policy', async () => {
    await context.db.update(settings).set({ autoCompleteAfterHours: 24 });
    const id = await appointment(await userId(registration().email), 'confirmed', later(HOUR));

    context.clock.advance(HOUR + 24 * HOUR - 1);
    expect(await run()).toMatchObject({ appointmentsCompleted: 0 });
    context.clock.advance(1);
    expect(await run()).toMatchObject({ appointmentsCompleted: 1 });
    expect(await statusOf(id)).toBe('completed');
  });

  it('keeps notifications and audit logs for the retention configured in the policy', async () => {
    await context.db.update(settings).set({ notificationRetentionDays: 7, auditRetentionDays: 30 });
    const patientId = await userId(registration().email);
    await context.db.insert(notifications).values(
      [7 * DAY + 1, 7 * DAY].map((age) => ({
        userId: patientId,
        audienceRole: 'admin' as const,
        type: 'user_registered' as const,
        createdAt: later(-age),
      })),
    );
    await context.db.insert(auditLogs).values(
      [30 * DAY + 1, 30 * DAY].map((age) => ({
        actorType: 'system' as const,
        action: 'test',
        createdAt: later(-age),
      })),
    );

    expect((await run()).purged).toEqual({ ...NOTHING_PURGED, notifications: 1, auditLogs: 1 });
  });

  it('purges old audit logs in batches and counts them all', async () => {
    const old = later(-181 * DAY);
    await context.db.execute(sql`
      insert into audit_logs (actor_type, action, created_at)
      select 'system', 'policy.updated', ${old.toISOString()}::timestamptz from generate_series(1, 5001)
    `);

    expect((await run()).purged).toEqual({ ...NOTHING_PURGED, auditLogs: 5001 });
    expect((await run()).purged).toEqual(NOTHING_PURGED);
  }, 60_000);

  it('purges expired sessions, reset tokens 48 hours after they expire, and old notifications and audit logs', async () => {
    const patientId = await userId(registration().email);
    context.clock.advance(12 * HOUR - 1);
    const token = (suffix: string, sinceExpiry: number, lifetime = HOUR) => {
      const expiresAt = later(-sinceExpiry);
      const createdAt = new Date(expiresAt.getTime() - lifetime);
      return { userId: patientId, tokenHash: suffix.padStart(64, '0'), createdAt, expiresAt, revokedAt: createdAt };
    };
    const welcome = { ...token('3', -12 * HOUR, 72 * HOUR), revokedAt: null };
    await context.db
      .insert(passwordResetTokens)
      .values([token('1', 48 * HOUR + 1), token('2', 48 * HOUR), welcome]);
    await context.db.insert(notifications).values(
      [90 * DAY + 1, 90 * DAY].map((age) => ({
        userId: patientId,
        audienceRole: 'admin' as const,
        type: 'user_registered' as const,
        createdAt: later(-age),
      })),
    );
    await context.db.insert(auditLogs).values(
      [180 * DAY + 1, 180 * DAY].map((age) => ({
        actorType: 'system' as const,
        action: 'test',
        createdAt: later(-age),
      })),
    );

    expect((await run()).purged).toEqual({ ...NOTHING_PURGED, resetTokens: 1, notifications: 1, auditLogs: 1 });
    context.clock.advance(1);
    expect((await run()).purged).toEqual({ ...NOTHING_PURGED, sessions: 2, resetTokens: 1, notifications: 1, auditLogs: 1 });
    expect((await run()).purged).toEqual(NOTHING_PURGED);
    const left = await context.db
      .select({ id: passwordResetTokens.id })
      .from(passwordResetTokens)
      .where(ne(passwordResetTokens.purpose, 'verify'));
    expect(left).toHaveLength(1);
  });

  it('deletes sign-ups never confirmed after 7 days, keeping confirmed accounts and pending ones with bookings', async () => {
    const pending = async (email: string, age: number, verified = false) => {
      const createdAt = later(-age);
      const [row] = await context.db
        .insert(users)
        .values({
          fullName: 'Cadastro Pendente',
          email,
          passwordHash: 'x',
          createdAt,
          emailVerifiedAt: verified ? createdAt : null,
        })
        .returning({ id: users.id });
      return row?.id ?? '';
    };
    await pending('antigo@email.com', 7 * DAY + 1);
    await pending('recente@email.com', 7 * DAY - 1);
    await pending('confirmado@email.com', 30 * DAY, true);
    await appointment(await pending('agendado@email.com', 30 * DAY), 'pending', later(DAY));

    expect((await run()).purged).toEqual({ ...NOTHING_PURGED, unverifiedAccounts: 1 });
    const left = await context.db.select({ email: users.email }).from(users).where(sql`full_name = 'Cadastro Pendente'`);
    expect(left.map(({ email }) => email).sort()).toEqual(['agendado@email.com', 'confirmado@email.com', 'recente@email.com']);
  });
});
