import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import type { Database, Transaction } from '../../database/pg-client.js';
import { specialties } from '../../database/schema/catalog.js';
import { doctorProfiles, doctorSpecialties } from '../../database/schema/doctor-profiles.js';
import type { Locale } from '../../lib/locale.js';
import { catalogName } from '../catalog/catalog.names.js';

export interface DoctorSpecialtyInput {
  specialtyId: string;
  rqe: string | null;
}

export interface DoctorSpecialty {
  id: string;
  name: string;
  council: string;
  rqe: string | null;
}

export interface DoctorProfileRow {
  council: string;
  unitId: string;
  registryNumber: string;
  registryUf: string;
}

export const practicesActive = (doctor: AnyPgColumn, specialtyId?: string): SQL =>
  sql`exists (select 1 from ${doctorSpecialties} join ${specialties} on ${specialties.id} = ${doctorSpecialties.specialtyId} where ${and(
    sql`${doctorSpecialties.doctorId} = ${doctor}`,
    eq(specialties.isActive, true),
    specialtyId ? eq(doctorSpecialties.specialtyId, specialtyId) : undefined,
  )})`;

export async function saveDoctorProfile(
  tx: Transaction,
  userId: string,
  profile: DoctorProfileRow,
  list: DoctorSpecialtyInput[],
): Promise<void> {
  const [primary] = list;
  if (!primary) throw new Error('A doctor profile needs at least one specialty');
  await tx.delete(doctorSpecialties).where(eq(doctorSpecialties.doctorId, userId));
  const row = { ...profile, specialtyId: primary.specialtyId };
  await tx.insert(doctorProfiles).values({ userId, ...row }).onConflictDoUpdate({ target: doctorProfiles.userId, set: row });
  await insertSpecialties(tx, userId, profile.council, list);
}

export async function insertSpecialties(
  tx: Transaction,
  doctorId: string,
  council: string,
  list: DoctorSpecialtyInput[],
): Promise<void> {
  await tx
    .insert(doctorSpecialties)
    .values(list.map(({ specialtyId, rqe }, position) => ({ doctorId, specialtyId, council, position, rqe })));
}

export async function specialtyIdsOf(
  db: Pick<Database, 'select'>,
  doctorId: string,
  onlyActive = false,
): Promise<string[]> {
  const rows = await db
    .select({ id: doctorSpecialties.specialtyId })
    .from(doctorSpecialties)
    .innerJoin(specialties, eq(specialties.id, doctorSpecialties.specialtyId))
    .where(and(eq(doctorSpecialties.doctorId, doctorId), onlyActive ? eq(specialties.isActive, true) : undefined))
    .orderBy(asc(doctorSpecialties.position));
  return rows.map(({ id }) => id);
}

export async function specialtiesOf(
  db: Pick<Database, 'select'>,
  doctorIds: string[],
  locale: Locale,
  onlyActive = false,
): Promise<Map<string, DoctorSpecialty[]>> {
  const byDoctor = new Map<string, DoctorSpecialty[]>();
  if (doctorIds.length === 0) return byDoctor;
  const rows = await db
    .select({
      doctorId: doctorSpecialties.doctorId,
      id: specialties.id,
      name: catalogName('specialty', locale),
      council: specialties.council,
      rqe: doctorSpecialties.rqe,
    })
    .from(doctorSpecialties)
    .innerJoin(specialties, eq(specialties.id, doctorSpecialties.specialtyId))
    .where(and(inArray(doctorSpecialties.doctorId, doctorIds), onlyActive ? eq(specialties.isActive, true) : undefined))
    .orderBy(asc(doctorSpecialties.doctorId), asc(doctorSpecialties.position));
  for (const { doctorId, ...specialty } of rows) byDoctor.set(doctorId, [...(byDoctor.get(doctorId) ?? []), specialty]);
  return byDoctor;
}
