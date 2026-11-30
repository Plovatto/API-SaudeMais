import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  pgTable,
  primaryKey,
  smallint,
  text,
  unique,
  uuid,
  type PgTableExtraConfigValue,
} from 'drizzle-orm/pg-core';
import { timestamps } from './columns.js';
import { MAX_DOCTOR_SPECIALTIES, specialties, units } from './catalog.js';
import { users } from './users.js';

export const APPOINTMENT_DURATIONS = [15, 20, 30, 45, 60] as const;
export type AppointmentDuration = (typeof APPOINTMENT_DURATIONS)[number];

export const RQE_PATTERN = '^[1-9][0-9]{0,5}$';

export const doctorProfiles = pgTable(
  'doctor_profiles',
  {
    userId: uuid('user_id').primaryKey(),
    specialtyId: uuid('specialty_id').notNull(),
    council: text('council').notNull(),
    unitId: uuid('unit_id').notNull(),
    registryNumber: text('registry_number').notNull(),
    registryUf: text('registry_uf').notNull(),
    appointmentDurationMin: smallint('appointment_duration_min').$type<AppointmentDuration>(),
    primaryPosition: smallint('primary_position').notNull().default(0),
    ...timestamps(),
  },
  (table): PgTableExtraConfigValue[] => [
    foreignKey({ name: 'doctor_profiles_user_id_fkey', columns: [table.userId], foreignColumns: [users.id] }).onDelete(
      'restrict',
    ),
    foreignKey({
      name: 'doctor_profiles_specialty_council_fkey',
      columns: [table.specialtyId, table.council],
      foreignColumns: [specialties.id, specialties.council],
    }).onDelete('restrict'),
    foreignKey({ name: 'doctor_profiles_unit_id_fkey', columns: [table.unitId], foreignColumns: [units.id] }).onDelete(
      'restrict',
    ),
    foreignKey({
      name: 'doctor_profiles_primary_specialty_fkey',
      columns: [table.userId, table.specialtyId, table.primaryPosition],
      foreignColumns: [doctorSpecialties.doctorId, doctorSpecialties.specialtyId, doctorSpecialties.position],
    }),
    unique('doctor_profiles_user_council_key').on(table.userId, table.council),
    unique('doctor_profiles_registry_key').on(table.council, table.registryUf, table.registryNumber),
    index('doctor_profiles_specialty_id_idx').on(table.specialtyId),
    index('doctor_profiles_unit_id_idx').on(table.unitId),
    check('doctor_profiles_registry_number_check', sql`registry_number ~ '^[1-9][0-9]{0,9}$'`),
    check('doctor_profiles_registry_uf_check', sql`registry_uf ~ '^[A-Z]{2}$'`),
    check('doctor_profiles_primary_position_check', sql`primary_position = 0`),
    check(
      'doctor_profiles_appointment_duration_min_check',
      sql.raw(`appointment_duration_min in (${APPOINTMENT_DURATIONS.join(', ')})`),
    ),
  ],
);

export const doctorSpecialties = pgTable(
  'doctor_specialties',
  {
    doctorId: uuid('doctor_id').notNull(),
    specialtyId: uuid('specialty_id').notNull(),
    council: text('council').notNull(),
    position: smallint('position').notNull(),
    rqe: text('rqe'),
    ...timestamps(),
  },
  (table): PgTableExtraConfigValue[] => [
    primaryKey({ name: 'doctor_specialties_pkey', columns: [table.doctorId, table.specialtyId] }),
    unique('doctor_specialties_doctor_position_key').on(table.doctorId, table.position),
    unique('doctor_specialties_doctor_specialty_position_key').on(table.doctorId, table.specialtyId, table.position),
    foreignKey({
      name: 'doctor_specialties_specialty_council_fkey',
      columns: [table.specialtyId, table.council],
      foreignColumns: [specialties.id, specialties.council],
    }).onDelete('restrict'),
    foreignKey({
      name: 'doctor_specialties_doctor_council_fkey',
      columns: [table.doctorId, table.council],
      foreignColumns: [doctorProfiles.userId, doctorProfiles.council],
    }).onDelete('cascade'),
    index('doctor_specialties_specialty_doctor_idx').on(table.specialtyId, table.doctorId),
    check('doctor_specialties_position_check', sql.raw(`position between 0 and ${MAX_DOCTOR_SPECIALTIES - 1}`)),
    check('doctor_specialties_rqe_check', sql.raw(`rqe ~ '${RQE_PATTERN}'`)),
  ],
);

export const appointmentDuration =
  sql<number>`coalesce(${doctorProfiles.appointmentDurationMin}, ${specialties.appointmentDurationMin})`.mapWith(Number);
