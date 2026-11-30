import { and, eq, inArray, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import {
  announcementSpecialties,
  announcements,
  announcementUnits,
} from '../../database/schema/announcements.js';
import { bookings, isActiveFuture } from '../../database/schema/bookings.js';
import { doctorProfiles, doctorSpecialties } from '../../database/schema/doctor-profiles.js';
import type { Role } from '../../database/schema/users.js';

type Person = AnyColumn | SQL | string;

interface TargetSet {
  everyone: SQL;
  includes: (column: AnyColumn) => SQL;
}

export interface Targets {
  units: TargetSet;
  specialties: TargetSet;
}

type AudienceTable = typeof announcementUnits | typeof announcementSpecialties;

const storedSet = (table: AudienceTable): TargetSet => {
  const ofAnnouncement = eq(table.announcementId, announcements.id);
  return {
    everyone: sql`not exists (select 1 from ${table} where ${ofAnnouncement})`,
    includes: (column) => sql`exists (select 1 from ${table} where ${ofAnnouncement} and ${eq(table.targetId, column)})`,
  };
};

const draftSet = (ids: readonly string[]): TargetSet => ({
  everyone: ids.length === 0 ? sql`true` : sql`false`,
  includes: (column) => inArray(column, [...ids]),
});

export const storedTargets: Targets = {
  units: storedSet(announcementUnits),
  specialties: storedSet(announcementSpecialties),
};

export const draftTargets = (unitIds: readonly string[], specialtyIds: readonly string[]): Targets => ({
  units: draftSet(unitIds),
  specialties: draftSet(specialtyIds),
});

const PAST_STATUSES = ['confirmed', 'completed', 'no_show'] as const;

const recentOrUpcoming = (now: Date): SQL =>
  sql`(${isActiveFuture(now)} or (${inArray(bookings.status, [...PAST_STATUSES])} and ${bookings.startsAt} <= ${now} and ${bookings.startsAt} > ${now}::timestamptz - interval '12 months'))`;

const within = ({ everyone, includes }: TargetSet, column: AnyColumn): SQL => sql`(${everyone} or ${includes(column)})`;

const patientMatches = (patient: Person, targets: Targets, now: Date): SQL =>
  sql`exists (select 1 from ${bookings} where ${and(
    eq(bookings.patientId, patient),
    recentOrUpcoming(now),
    within(targets.units, bookings.unitId),
    within(targets.specialties, bookings.specialtyId),
  )})`;

const doctorMatches = (doctor: Person, targets: Targets): SQL =>
  sql`exists (select 1 from ${doctorProfiles} join ${doctorSpecialties} on ${doctorSpecialties.doctorId} = ${doctorProfiles.userId} where ${and(
    eq(doctorProfiles.userId, doctor),
    within(targets.units, doctorProfiles.unitId),
    within(targets.specialties, doctorSpecialties.specialtyId),
  )})`;

export function reaches(role: Role, user: Person, targets: Targets, now: Date): SQL {
  if (role === 'admin') return sql`true`;
  const everyone = sql`(${targets.units.everyone} and ${targets.specialties.everyone})`;
  const matches = role === 'doctor' ? doctorMatches(user, targets) : patientMatches(user, targets, now);
  return sql`(${everyone} or ${matches})`;
}
