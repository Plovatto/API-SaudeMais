import { sql } from 'drizzle-orm';
import { boolean, check, date, index, pgTable, text, unique } from 'drizzle-orm/pg-core';
import { citext, isCpf, isE164, isOneOf, timestamptz, uuidv7Id } from './columns.js';
import { DEFAULT_LOCALE, locales } from './locales.js';
import { isBirthDate, sexes } from './users.js';

export const signUpMailKinds = ['confirmation', 'notice'] as const;
export type SignUpMailKind = (typeof signUpMailKinds)[number];

export const pendingSignUps = pgTable(
  'pending_sign_ups',
  {
    id: uuidv7Id(),
    email: citext('email').notNull(),
    fullName: text('full_name').notNull(),
    phone: text('phone'),
    cpf: text('cpf').notNull(),
    sex: text('sex', { enum: sexes }).notNull(),
    birthDate: date('birth_date', { mode: 'string' }).notNull(),
    passwordHash: text('password_hash').notNull(),
    termsVersion: text('terms_version').notNull(),
    locale: text('locale', { enum: locales }).notNull().default(DEFAULT_LOCALE),
    tokenHash: text('token_hash').notNull(),
    requestKeyHash: text('request_key_hash'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    expiresAt: timestamptz('expires_at').notNull(),
  },
  (table) => [
    unique('pending_sign_ups_token_hash_key').on(table.tokenHash),
    index('pending_sign_ups_email_idx').on(table.email),
    index('pending_sign_ups_expires_at_idx').on(table.expiresAt),
    check('pending_sign_ups_full_name_check', sql`char_length(full_name) between 2 and 120`),
    check('pending_sign_ups_email_check', sql`char_length(email) between 3 and 254`),
    check('pending_sign_ups_phone_check', isE164('phone')),
    check('pending_sign_ups_cpf_check', isCpf('cpf')),
    check('pending_sign_ups_sex_check', isOneOf('sex', sexes)),
    check('pending_sign_ups_birth_date_check', isBirthDate('birth_date')),
    check('pending_sign_ups_password_hash_check', sql`char_length(password_hash) between 1 and 512`),
    check('pending_sign_ups_terms_version_check', sql`char_length(terms_version) between 1 and 20`),
    check('pending_sign_ups_token_hash_check', sql`token_hash ~ '^[0-9a-f]{64}$'`),
    check('pending_sign_ups_request_key_hash_check', sql`request_key_hash ~ '^[0-9a-f]{64}$'`),
    check('pending_sign_ups_period_check', sql`expires_at > created_at`),
    check('pending_sign_ups_locale_check', isOneOf('locale', locales)),
  ],
);

export const signUpMails = pgTable(
  'sign_up_mails',
  {
    id: uuidv7Id(),
    email: citext('email').notNull(),
    kind: text('kind', { enum: signUpMailKinds }).notNull(),
    network: text('network'),
    suppressed: boolean('suppressed').notNull().default(false),
    sentAt: timestamptz('sent_at').notNull().defaultNow(),
  },
  (table) => [
    index('sign_up_mails_email_kind_sent_at_idx').on(table.email, table.kind, table.sentAt),
    index('sign_up_mails_sent_at_idx').on(table.sentAt),
    index('sign_up_mails_network_sent_at_idx').on(table.network, table.sentAt),
    check('sign_up_mails_kind_check', isOneOf('kind', signUpMailKinds)),
    check('sign_up_mails_network_check', sql`char_length(network) between 1 and 64`),
  ],
);
