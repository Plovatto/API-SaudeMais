import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '@/database/migrate.js';
import { createDb, type Database } from '@/database/pg-client.js';
import { ClinicalListsService, type Writer } from '@/modules/clinical-lists/clinical-lists.service.js';
import { ensureIcdCatalog } from '@/modules/icd-codes/icd-codes.catalog.js';
import { buildTestApp } from '../test/support/build-test-app.js';
import { fixedClock } from '../test/support/fixed-clock.js';
import { START } from '../test/support/users.js';
import { createCleanPool } from './support/pg-test-pool.js';

describe('clinical lists on PostgreSQL', () => {
  let pool: pg.Pool;
  let db: Database;
  let service: ClinicalListsService;
  let patientId: string;
  let doctorId: string;
  let icdId: string;

  const rejects = (statement: string, values: unknown[]) => expect(pool.query(statement, values)).rejects.toMatchObject({});
  const violation = async (statement: string, values: unknown[], constraint: string) => {
    await expect(pool.query(statement, values)).rejects.toMatchObject({ constraint });
  };
  const patientAllergy = 'insert into allergies (patient_id, substance, category, severity, source, recorded_by) values ($1, $2, $3, $4, $5, $6)';

  beforeAll(async () => {
    pool = await createCleanPool();
    await runMigrations(pool);
    db = createDb(pool);
    const context = buildTestApp({}, { db, clock: fixedClock(START) });
    await context.modules.seed.service.seed();
    service = new ClinicalListsService(db, context.modules.freeText, fixedClock(START));
    const pair = await pool.query<{ patient_id: string; doctor_id: string }>(
      "select patient_id, doctor_id from bookings where kind = 'appointment' and doctor_id is not null order by starts_at limit 1",
    );
    patientId = pair.rows[0]?.patient_id ?? '';
    doctorId = pair.rows[0]?.doctor_id ?? '';
    await ensureIcdCatalog(db, [{ code: 'I10', name: 'Hipertensão essencial (primária)' }]);
    const icd = await pool.query<{ id: string }>("select id from icd_codes where code = 'I10'");
    icdId = icd.rows[0]?.id ?? '';
  });

  afterAll(async () => {
    await pool.end();
  });

  it('loads the ICD catalog concurrently without duplicates', async () => {
    const entries = [
      { code: 'E11.9', name: 'Diabetes mellitus não-insulino-dependente - sem complicações' },
      { code: 'J45', name: 'Asma' },
    ];
    await Promise.all([ensureIcdCatalog(db, entries, { version: 'TEST' }), ensureIcdCatalog(db, entries, { version: 'TEST' })]);
    const rows = await pool.query<{ total: number }>("select count(*)::int as total from icd_codes where version = 'TEST'");
    expect(rows.rows[0]?.total).toBe(2);
    await violation(
      "insert into icd_codes (code_system, version, code, name) values ('ICD-10', 'TEST', 'J4', 'Asma')",
      [],
      'icd_codes_code_check',
    );
  });

  it('keeps one active allergy per substance, ignoring case, and refuses padded names', async () => {
    await pool.query(patientAllergy, [patientId, 'Dipirona', 'medication', 'severe', 'patient', patientId]);
    await violation(patientAllergy, [patientId, 'DIPIRONA', 'medication', 'mild', 'patient', patientId], 'allergies_patient_id_substance_key');
    await violation(patientAllergy, [patientId, 'Pólen ', 'environment', 'mild', 'patient', patientId], 'allergies_substance_check');
    await pool.query("update allergies set removed_by = $1, removed_at = now() + interval '1 second' where patient_id = $1", [patientId]);
    await pool.query(patientAllergy, [patientId, 'dipirona', 'medication', 'mild', 'patient', patientId]);
  });

  it('ties the source to who recorded and confirmed the entry', async () => {
    await violation(patientAllergy, [patientId, 'Látex', 'environment', 'mild', 'doctor', doctorId], 'allergies_source_rules_check');
    await violation(patientAllergy, [patientId, 'Látex', 'environment', 'mild', 'patient', doctorId], 'allergies_source_rules_check');
    await violation(
      'insert into allergies (patient_id, substance, category, severity, source, recorded_by, confirmed_by, confirmed_at) values ($1, $2, $3, $4, $5, $1, $1, now())',
      [patientId, 'Látex', 'environment', 'mild', 'patient'],
      'allergies_not_self_check',
    );
    await violation(
      "insert into allergies (patient_id, substance, category, severity, source, recorded_by, confirmed_by) values ($1, 'Látex', 'food', 'mild', 'patient', $1, $2)",
      [patientId, doctorId],
      'allergies_confirmation_check',
    );
    await violation(
      "insert into allergies (patient_id, substance, category, severity, source, recorded_by) values ($1, 'Látex', 'food', 'fatal', 'patient', $1)",
      [patientId],
      'allergies_severity_check',
    );
  });

  it('checks problem status, dates, duplicates and the recording doctor', async () => {
    const insert =
      'insert into problems (patient_id, icd_code_id, clinical_status, resolved_on, verification, onset_on, recorded_by) values ($1, $2, $3, $4, $5, $6, $7)';
    await pool.query(insert, [patientId, icdId, 'active', null, 'confirmed', '2025-01-01', doctorId]);
    await violation(insert, [patientId, icdId, 'active', null, 'hypothesis', null, doctorId], 'problems_patient_id_icd_code_id_key');
    await pool.query(insert, [patientId, icdId, 'resolved', '2025-06-01', 'confirmed', null, doctorId]);
    await violation(insert, [patientId, icdId, 'resolved', null, 'confirmed', null, doctorId], 'problems_resolution_check');
    await violation(insert, [patientId, icdId, 'resolved', '2024-01-01', 'confirmed', '2025-01-01', doctorId], 'problems_resolution_check');
    await violation(insert, [patientId, icdId, 'resolved', '2025-06-01', 'confirmed', null, patientId], 'problems_not_self_check');
    await rejects(insert, [patientId, icdId, 'active', null, 'probable', null, doctorId]);
  });

  it('checks the medication stop dates', async () => {
    const insert =
      "insert into medications (patient_id, name, status, started_on, stopped_on, source, recorded_by) values ($1, 'Losartana', $2, $3, $4, 'patient', $1)";
    await pool.query(insert, [patientId, 'stopped', '2025-01-01', '2025-02-01']);
    await violation(insert, [patientId, 'stopped', null, null], 'medications_stop_check');
    await violation(insert, [patientId, 'in_use', null, '2025-02-01'], 'medications_stop_check');
    await violation(insert, [patientId, 'stopped', '2025-03-01', '2025-02-01'], 'medications_stop_check');
  });

  it('never leaves a denial of allergies next to an active allergy under concurrent writes', async () => {
    await pool.query('update allergies set removed_by = $1, removed_at = now() + interval \'1 second\' where patient_id = $1 and removed_at is null', [patientId]);
    const writer: Writer = { actor: { actorId: patientId, ip: null }, patientId, source: 'patient' };
    await Promise.allSettled([
      service.setAllergyStatus(writer, { status: 'no_known_allergies' }),
      service.addAllergy(writer, { substance: 'Amendoim', category: 'food', severity: 'severe' }),
    ]);
    const state = await pool.query<{ allergies: number; statements: number }>(
      `select (select count(*)::int from allergies where patient_id = $1 and removed_at is null) as allergies,
        (select count(*)::int from allergy_statements where patient_id = $1) as statements`,
      [patientId],
    );
    const row = state.rows[0];
    expect(row && row.allergies > 0 && row.statements > 0).toBe(false);
  });

  it('accepts only one of two concurrent reports of the same substance', async () => {
    const writer: Writer = { actor: { actorId: patientId, ip: null }, patientId, source: 'patient' };
    const results = await Promise.allSettled([
      service.addAllergy(writer, { substance: 'Penicilina', category: 'medication', severity: 'severe' }),
      service.addAllergy(writer, { substance: 'penicilina', category: 'medication', severity: 'severe' }),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({ reason: { status: 409 } });
  });
});
