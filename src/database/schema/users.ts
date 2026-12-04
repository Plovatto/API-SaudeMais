import { sql } from 'drizzle-orm';
import { boolean, check, date, foreignKey, pgTable, primaryKey, text, unique, uuid } from 'drizzle-orm/pg-core';
import { citext, isCpf, isE164, isOneOf, timestamptz, uuidv7Id } from './columns.js';
import { locales } from './locales.js';

export const roles = ['patient', 'doctor', 'admin'] as const;
export type Role = (typeof roles)[number];

export const sexes = ['female', 'male', 'intersex'] as const;
export type Sex = (typeof sexes)[number];

export const EARLIEST_BIRTH_DATE = '1900-01-01';

export const isBirthDate = (column: string) => sql.raw(`${column} >= '${EARLIEST_BIRTH_DATE}'`);

export const users = pgTable(
  'users',
  {
    id: uuidv7Id(),
    fullName: text('full_name').notNull(),
    email: citext('email').notNull(),
    phone: text('phone'),
    birthDate: date('birth_date', { mode: 'string' }),
    cpf: text('cpf'),
    heldCpf: text('held_cpf'),
    sex: text('sex', { enum: sexes }),
    locale: text('locale', { enum: locales }),
    localeChosen: boolean('locale_chosen').notNull().default(false),
    passwordHash: text('password_hash').notNull(),
    passwordChangedAt: timestamptz('password_changed_at'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
    deactivatedAt: timestamptz('deactivated_at'),
    anonymizedAt: timestamptz('anonymized_at'),
  },
  (table) => [
    unique('users_email_key').on(table.email),
    unique('users_cpf_key').on(table.cpf),
    check('users_full_name_check', sql`char_length(full_name) between 2 and 120`),
    check('users_email_check', sql`char_length(email) between 3 and 254`),
    check('users_phone_check', isE164('phone')),
    check('users_birth_date_check', isBirthDate('birth_date')),
    check('users_cpf_check', isCpf('cpf')),
    check('users_held_cpf_check', isCpf('held_cpf')),
    check('users_held_cpf_unverified_check', sql`cpf is null or held_cpf is null`),
    check('users_sex_check', isOneOf('sex', sexes)),
    check('users_password_hash_check', sql`char_length(password_hash) between 1 and 512`),
    check('users_locale_check', isOneOf('locale', locales)),
    check('users_locale_chosen_check', sql`not locale_chosen or locale is not null`),
    check(
      'users_anonymized_check',
      sql`anonymized_at is null or (deactivated_at is not null and password_changed_at is not null and phone is null and birth_date is null and cpf is null and held_cpf is null and sex is null and locale is null and email = 'deleted-' || id::text || '@anonymized.invalid')`,
    ),
  ],
);

export const termsAcceptances = pgTable(
  'terms_acceptances',
  {
    userId: uuid('user_id').notNull(),
    termsVersion: text('terms_version').notNull(),
    acceptedAt: timestamptz('accepted_at').notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'terms_acceptances_pkey',
      columns: [table.userId, table.termsVersion],
    }),
    foreignKey({
      name: 'terms_acceptances_user_id_fkey',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    check('terms_acceptances_terms_version_check', sql`char_length(terms_version) between 1 and 20`),
  ],
);

export const userRoles = pgTable(
  'user_roles',
  {
    userId: uuid('user_id').notNull(),
    role: text('role', { enum: roles }).notNull(),
    grantedBy: uuid('granted_by'),
    grantedAt: timestamptz('granted_at').notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'user_roles_pkey',
      columns: [table.userId, table.role],
    }),
    foreignKey({
      name: 'user_roles_user_id_fkey',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'user_roles_granted_by_fkey',
      columns: [table.grantedBy],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    check('user_roles_role_check', isOneOf('role', roles)),
  ],
);
