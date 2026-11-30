import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '@/database/migrate.js';
import { createDb } from '@/database/pg-client.js';
import type { SignatureRequests } from '@/modules/document-signing/document-signing.model.js';
import { EXAMPLE_PATIENT } from '@/modules/seed/seed.data.js';
import { hashToken } from '@/modules/users/user.token.js';
import { DemoCertificateAuthority, ed25519PrivateKey, newDemoCa } from '@/sign-simulator/provider.js';
import { buildTestApp } from '../test/support/build-test-app.js';
import { fixedClock } from '../test/support/fixed-clock.js';
import { START } from '../test/support/users.js';
import { createCleanPool } from './support/pg-test-pool.js';

const API_KEY = `ssig_0a1b2c3d_${'k'.repeat(43)}`;
const ca = newDemoCa();
const caKey = ed25519PrivateKey(ca.privateKey);
if (!caKey) throw new Error('Invalid demo CA');
const authority = new DemoCertificateAuthority(caKey);
const certificate = { startDate: '2026-11-20', days: 2, includeCid: false, cid: null, note: null };

describe('document_signatures on PostgreSQL', () => {
  let pool: pg.Pool;
  let context: ReturnType<typeof buildTestApp>;
  let appointment: { id: string; doctor_id: string };

  beforeAll(async () => {
    pool = await createCleanPool();
    await runMigrations(pool);
    context = buildTestApp({}, { db: createDb(pool), clock: fixedClock(START), signatureCaKeys: [ca.publicKey] });
    await context.modules.seed.service.seed();
    await context.modules.maintenance.run();
    await pool.query(
      `insert into integration_clients (name, key_prefix, api_key_hash, scope, created_by)
       select 'Provedor de Assinatura', '0a1b2c3d', $1, 'signature', id from users order by created_at limit 1`,
      [hashToken(API_KEY)],
    );
    const completed = await pool.query<{ id: string; doctor_id: string }>(
      `select b.id, b.doctor_id from bookings b join users u on u.id = b.patient_id
       where b.kind = 'appointment' and b.status = 'completed' and u.email = $1
       order by b.starts_at limit 1`,
      [EXAMPLE_PATIENT.email],
    );
    appointment = completed.rows[0] ?? { id: '', doctor_id: '' };
  });

  afterAll(async () => {
    await pool.end();
  });

  const issue = async () => {
    const document = await context.modules.clinicalDocuments.service.issue(
      appointment.id,
      { actorId: appointment.doctor_id, ip: null },
      { kind: 'certificate', content: certificate },
      'pt',
    );
    const queue = await request(context.app).get('/api/integrations/signature/requests').set('X-Api-Key', API_KEY).expect(200);
    const entry = (queue.body as SignatureRequests).find((item) => item.documentId === document.id);
    if (!entry) throw new Error('No signature request');
    return entry;
  };
  const submit = (body: object) =>
    request(context.app).post('/api/integrations/signature/signatures').set('X-Api-Key', API_KEY).send(body);
  const signatureRow = (id: string) =>
    pool.query<{ signature: string | null; cancelled_at: Date | null }>(
      'select signature, cancelled_at from document_signatures where document_id = $1',
      [id],
    );

  it('rejects malformed rows', async () => {
    const entry = await issue();
    const signed = authority.sign(entry, START);
    const update = (set: string, values: unknown[] = []) =>
      pool.query(`update document_signatures set ${set} where document_id = $1`, [entry.documentId, ...values]);

    await expect(update('signature = $2', [signed.signature])).rejects.toMatchObject({
      code: '23514',
      constraint: 'document_signatures_state_check',
    });
    await expect(
      pool.query(
        `insert into document_signatures (document_id, digest, signer, requested_at) values ($1, 'abc', '{}', now())`,
        [entry.documentId],
      ),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(update("cancelled_at = '2000-01-01T00:00:00Z'")).rejects.toMatchObject({
      constraint: 'document_signatures_cancelled_check',
    });
  });

  it('settles a request once and never deletes it', async () => {
    const entry = await issue();
    await submit(authority.sign(entry, START)).expect(201);

    await expect(
      pool.query('update document_signatures set cancelled_at = now() where document_id = $1', [entry.documentId]),
    ).rejects.toMatchObject({ code: '23001' });
    await expect(
      pool.query("update document_signatures set certificate_subject = 'CN=Outro' where document_id = $1", [entry.documentId]),
    ).rejects.toMatchObject({ code: '23001' });
    await expect(pool.query('delete from document_signatures where document_id = $1', [entry.documentId])).rejects.toMatchObject({
      code: '23001',
    });
  });

  it('keeps certificate serials unique', async () => {
    const first = await issue();
    const second = await issue();
    await submit(authority.sign(first, START)).expect(201);
    const { rows } = await pool.query<{ certificate_serial: string }>(
      'select certificate_serial from document_signatures where document_id = $1',
      [first.documentId],
    );

    await expect(
      pool.query(
        `update document_signatures set client_id = c.client_id, signature = c.signature, certificate = c.certificate,
           certificate_serial = $2, certificate_subject = c.certificate_subject, certificate_issuer = c.certificate_issuer,
           signed_at = c.signed_at, received_at = c.received_at
         from document_signatures c where c.document_id = $3 and document_signatures.document_id = $1`,
        [second.documentId, rows[0]?.certificate_serial, first.documentId],
      ),
    ).rejects.toMatchObject({ code: '23505', constraint: 'document_signatures_certificate_serial_key' });
  });

  it('accepts only one of two simultaneous different signatures', async () => {
    const entry = await issue();

    const responses = await Promise.all([submit(authority.sign(entry, START)), submit(authority.sign(entry, START))]);

    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
    expect(responses.find((response) => response.status === 409)?.body).toMatchObject({ code: 'ALREADY_SIGNED' });
  });

  it('never ends signed and cancelled when a revocation races a signature', async () => {
    const entry = await issue();

    const [signature] = await Promise.all([
      submit(authority.sign(entry, START)),
      context.modules.clinicalDocuments.service.revoke(entry.documentId, { actorId: appointment.doctor_id, ip: null }, 'Erro.'),
    ]);

    const { rows } = await signatureRow(entry.documentId);
    const row = rows[0];
    if (signature.status === 201) expect(row).toMatchObject({ cancelled_at: null, signature: expect.any(String) as string });
    else {
      expect(signature.body).toMatchObject({ code: 'DOCUMENT_REVOKED' });
      expect(row).toMatchObject({ signature: null, cancelled_at: expect.any(Date) as Date });
    }
  });
});
