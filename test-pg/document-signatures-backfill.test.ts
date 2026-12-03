import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrationsFolder, runMigrations } from '@/database/migrate.js';
import { createCleanPool } from './support/pg-test-pool.js';

const BACKFILL = '0040_document_signatures';

interface Journal {
  entries: { tag: string }[];
}

function migrationsUntil(tag: string, { including = false } = {}): string {
  const journal = JSON.parse(readFileSync(join(migrationsFolder, 'meta', '_journal.json'), 'utf8')) as Journal;
  const index = journal.entries.findIndex((entry) => entry.tag === tag);
  if (index < 0) throw new Error(`Migration ${tag} not found`);
  const folder = mkdtempSync(join(tmpdir(), 'migrations-until-'));
  mkdirSync(join(folder, 'meta'));
  const entries = journal.entries.slice(0, including ? index + 1 : index);
  for (const { tag: name } of entries) copyFileSync(join(migrationsFolder, `${name}.sql`), join(folder, `${name}.sql`));
  writeFileSync(join(folder, 'meta', '_journal.json'), JSON.stringify({ ...journal, entries }));
  return folder;
}

const items = [{ medication: 'Dipirona 500 mg', dosage: '1 comprimido', instructions: 'De 6 em 6 horas' }];
const legacy = { items, note: null };
const antimicrobial = { type: 'antimicrobial', items, note: null, patientAge: 40, patientSex: 'female' };
const certificate = { startDate: '2026-11-20', days: 2, includeCid: false, cid: null, note: null };

describe(`${BACKFILL} backfill on PostgreSQL`, () => {
  let pool: pg.Pool;
  let earlier = '';
  let through = '';
  const ids: Record<'legacy' | 'revoked' | 'typed' | 'certificate', string> = {
    legacy: '',
    revoked: '',
    typed: '',
    certificate: '',
  };

  beforeAll(async () => {
    pool = await createCleanPool();
    earlier = migrationsUntil(BACKFILL);
    through = migrationsUntil(BACKFILL, { including: true });
    await runMigrations(pool, earlier);
    const client = await pool.connect();
    try {
      await client.query('begin');
      await client.query('set local session_replication_role = replica');
      const insert = async (kind: string, payload: object, code: string, revoked = false) => {
        const { rows } = await client.query<{ id: string }>(
          `insert into clinical_documents
             (id, booking_id, doctor_id, patient_id, kind, payload, verification_code, locale, issued_at, revoked_at, revoke_reason)
           values (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), $1, $2, $3, 'pt',
             '2026-11-20T12:00:00Z', $4, $5)
           returning id`,
          [kind, payload, code, revoked ? '2026-11-21T12:00:00Z' : null, revoked ? 'Emitido por engano' : null],
        );
        return rows[0]?.id ?? '';
      };
      ids.legacy = await insert('prescription', legacy, 'DOC-AAAAA1');
      ids.revoked = await insert('prescription', legacy, 'DOC-AAAAA2', true);
      ids.typed = await insert('prescription', antimicrobial, 'DOC-AAAAA3');
      ids.certificate = await insert('certificate', certificate, 'DOC-AAAAA4');
      await client.query('commit');
    } catch (err) {
      await client.query('rollback');
      throw err;
    } finally {
      client.release();
    }
    await runMigrations(pool, through);
  });

  afterAll(async () => {
    await pool.end();
    rmSync(earlier, { recursive: true, force: true });
    rmSync(through, { recursive: true, force: true });
  });

  const payloadOf = async (id: string) =>
    (await pool.query<{ payload: unknown }>('select payload from clinical_documents where id = $1', [id])).rows[0]
      ?.payload;

  it('marks every earlier prescription as simple, revoked ones included, keeping its content', async () => {
    expect(await payloadOf(ids.legacy)).toEqual({ ...legacy, type: 'simple' });
    expect(await payloadOf(ids.revoked)).toEqual({ ...legacy, type: 'simple' });
  });

  it('leaves typed prescriptions and other documents untouched', async () => {
    expect(await payloadOf(ids.typed)).toEqual(antimicrobial);
    expect(await payloadOf(ids.certificate)).toEqual(certificate);
  });

  it('turns the revoke-only guard back on after the backfill', async () => {
    const { rows } = await pool.query<{ tgenabled: string }>(
      "select tgenabled from pg_trigger where tgname = 'clinical_documents_revoke_only'",
    );

    expect(rows).toEqual([{ tgenabled: 'O' }]);
    await expect(
      pool.query(`update clinical_documents set payload = payload || '{"note":"x"}' where id = $1`, [ids.legacy]),
    ).rejects.toMatchObject({ code: '23001' });
  });
});
