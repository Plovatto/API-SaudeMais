import { sql } from 'drizzle-orm';
import { check, pgTable, text, unique } from 'drizzle-orm/pg-core';
import { isOneOf, timestamptz, uuidv7Id } from './columns.js';

export const icdCodeSystems = ['ICD-10'] as const;
export type IcdCodeSystem = (typeof icdCodeSystems)[number];

export const ICD10_CODE_PATTERN = '^[A-Z][0-9]{2}(\\.[0-9])?$';
export const MAX_ICD_VERSION = 40;
export const MAX_ICD_NAME = 300;

export const diagnosisVerifications = ['hypothesis', 'confirmed'] as const;
export type DiagnosisVerification = (typeof diagnosisVerifications)[number];

export const icdCodes = pgTable(
  'icd_codes',
  {
    id: uuidv7Id(),
    codeSystem: text('code_system', { enum: icdCodeSystems }).notNull(),
    version: text('version').notNull(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (table) => [
    unique('icd_codes_code_system_version_code_key').on(table.codeSystem, table.version, table.code),
    check('icd_codes_code_system_check', isOneOf('code_system', icdCodeSystems)),
    check('icd_codes_version_check', sql.raw(`char_length(version) between 1 and ${MAX_ICD_VERSION}`)),
    check('icd_codes_code_check', sql.raw(`code_system <> 'ICD-10' or code ~ '${ICD10_CODE_PATTERN}'`)),
    check('icd_codes_name_check', sql.raw(`char_length(name) <= ${MAX_ICD_NAME} and name ~ '\\S'`)),
  ],
);
