import { and, asc, count, eq, gt, inArray, isNull, lt, type SQL } from 'drizzle-orm';
import type { PgSelect } from 'drizzle-orm/pg-core';
import { readSnapshot, type Database } from '../../database/pg-client.js';
import { bookings, isActiveFuture } from '../../database/schema/bookings.js';
import { settings, specialties, units } from '../../database/schema/catalog.js';
import { appointmentDuration, doctorProfiles } from '../../database/schema/doctor-profiles.js';
import { doctorScheduleDays, doctorScheduleRanges } from '../../database/schema/doctor-schedule.js';
import { users } from '../../database/schema/users.js';
import type { Locale } from '../../lib/locale.js';
import { pageOf, type Page } from '../../lib/pagination.js';
import { unaccentMatch } from '../../lib/search.js';
import { civilDate, civilDateIn, CLINIC_TIME_ZONE, DAY } from '../../lib/time.js';
import type { SlotRequest } from '../../lib/time-slots.js';
import { completedVisitsOf, placeColumns } from '../bookings/bookings.repository.js';
import { blockedDatesFrom, hoursOf } from '../doctor-schedule/doctor-schedule.repository.js';
import { closedDatesFrom, type DayPeriod } from '../unit-closures/unit-closures.availability.js';
import { hasRole } from '../users/user.repository.js';
import { practicesActive, specialtiesOf, specialtyIdsOf } from './doctor-specialties.js';
import type { Doctor, DoctorsQuery } from './doctors.model.js';

export type SlotContext = Pick<
  SlotRequest,
  'ranges' | 'unitHours' | 'durationMin' | 'minLeadMinutes' | 'bookingHorizonDays' | 'blockedDates'
> & { unitId: string; specialtyIds: string[]; closedDates: string[] };

interface Period {
  from: Date;
  to: Date;
  now: Date;
}

const doctorColumns = (locale: Locale) => ({
  id: users.id,
  fullName: users.fullName,
  ...placeColumns(locale),
  registry: { number: doctorProfiles.registryNumber, uf: doctorProfiles.registryUf },
});

function joinProfile<Q extends PgSelect>(query: Q) {
  return query
    .innerJoin(doctorProfiles, eq(doctorProfiles.userId, users.id))
    .innerJoin(specialties, eq(specialties.id, doctorProfiles.specialtyId))
    .innerJoin(units, eq(units.id, doctorProfiles.unitId));
}

export const bookable = and(
  hasRole('doctor'),
  isNull(users.deactivatedAt),
  practicesActive(users.id),
  eq(units.isActive, true),
);

export class DoctorsRepository {
  constructor(private readonly db: Database) {}

  async page(
    { specialtyId, id, search, page, pageSize }: DoctorsQuery,
    locale: Locale,
    patientId: string,
  ): Promise<Page<Doctor>> {
    const where = and(
      bookable,
      specialtyId ? practicesActive(users.id, specialtyId) : undefined,
      id ? eq(users.id, id) : undefined,
      search ? unaccentMatch(users.fullName, search) : undefined,
    );
    const query = joinProfile(this.db.select(doctorColumns(locale)).from(users).$dynamic())
      .where(where)
      .orderBy(asc(users.fullName), asc(users.id))
      .$dynamic();
    const result = await pageOf(query, { page, pageSize }, async () => {
      const [row] = await joinProfile(this.db.select({ total: count() }).from(users).$dynamic()).where(where);
      return row?.total ?? 0;
    });
    const ids = result.items.map((doctor) => doctor.id);
    const [listed, seen] = await Promise.all([
      specialtiesOf(this.db, ids, locale, true),
      this.seenBy(patientId, ids),
    ]);
    return {
      ...result,
      items: result.items.map((doctor) => {
        const active = listed.get(doctor.id) ?? [];
        const [primary] = active;
        const specialty = primary ? { id: primary.id, name: primary.name, council: primary.council } : doctor.specialty;
        return { ...doctor, specialty, specialties: active, seenBefore: seen.has(doctor.id) };
      }),
    };
  }

  private async seenBy(patientId: string, doctorIds: string[]): Promise<Set<string>> {
    if (doctorIds.length === 0) return new Set();
    const rows = await this.db
      .selectDistinct({ doctorId: bookings.doctorId })
      .from(bookings)
      .where(and(completedVisitsOf(patientId), inArray(bookings.doctorId, doctorIds)));
    return new Set(rows.flatMap(({ doctorId }) => (doctorId ? [doctorId] : [])));
  }

  bookingContext(
    doctorId: string,
    { from, to, now }: Period,
    except: SQL | undefined,
  ): Promise<(SlotContext & Pick<SlotRequest, 'busy'>) | undefined> {
    return this.db.transaction(async (tx) => {
      const context = await slotContext(tx, doctorId, now);
      if (!context) return undefined;
      const busy = await tx
        .select({ startsAt: bookings.startsAt, endsAt: bookings.endsAt })
        .from(bookings)
        .where(
          and(
            eq(bookings.doctorId, doctorId),
            eq(bookings.kind, 'appointment'),
            isActiveFuture(now),
            lt(bookings.startsAt, to),
            gt(bookings.endsAt, from),
            except,
          ),
        );
      return { ...context, busy };
    }, readSnapshot);
  }
}

export async function slotContext(
  db: Pick<Database, 'select'>,
  doctorId: string,
  now: Date,
): Promise<SlotContext | undefined> {
  const [doctor] = await joinProfile(
    db
      .select({
        durationMin: appointmentDuration,
        unitId: units.id,
      })
      .from(users)
      .$dynamic(),
  ).where(and(eq(users.id, doctorId), bookable));
  if (!doctor) return undefined;
  const ranges = await db
    .select({
      weekday: doctorScheduleRanges.weekday,
      startMin: doctorScheduleRanges.startMin,
      endMin: doctorScheduleRanges.endMin,
    })
    .from(doctorScheduleRanges)
    .innerJoin(
      doctorScheduleDays,
      and(
        eq(doctorScheduleDays.doctorId, doctorScheduleRanges.doctorId),
        eq(doctorScheduleDays.weekday, doctorScheduleRanges.weekday),
      ),
    )
    .where(and(eq(doctorScheduleRanges.doctorId, doctorId), eq(doctorScheduleDays.isActive, true)));
  const { durationMin, unitId } = doctor;
  const specialtyIds = await specialtyIdsOf(db, doctorId, true);
  const policy = await slotPolicy(db);
  const window = bookingWindow(policy, now);
  const closedDates = await closedDatesFrom(db, unitId, window);
  return {
    durationMin,
    unitId,
    specialtyIds,
    ranges,
    unitHours: await hoursOf(db, unitId),
    blockedDates: [...(await blockedDatesFrom(db, doctorId, window)), ...closedDates],
    closedDates,
    ...policy,
  };
}

export function bookingWindow({ bookingHorizonDays }: Pick<SlotRequest, 'bookingHorizonDays'>, now: Date): DayPeriod {
  const from = civilDateIn(CLINIC_TIME_ZONE, now);
  return { from, to: civilDate(Date.parse(from) + (bookingHorizonDays + 1) * DAY) };
}

export async function slotPolicy(
  db: Pick<Database, 'select'>,
): Promise<Pick<SlotRequest, 'minLeadMinutes' | 'bookingHorizonDays'>> {
  const [policy] = await db
    .select({ minLeadMinutes: settings.minLeadMinutes, bookingHorizonDays: settings.bookingHorizonDays })
    .from(settings);
  if (!policy) throw new Error('Settings row is missing');
  return policy;
}
