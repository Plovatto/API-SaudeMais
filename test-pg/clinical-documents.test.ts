import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '@/database/migrate.js';
import { createDb } from '@/database/pg-client.js';
import { ClinicalDocumentsRepository } from '@/modules/clinical-documents/clinical-documents.repository.js';
import { ClinicalDocumentsService } from '@/modules/clinical-documents/clinical-documents.service.js';
import { SignatureVerifier } from '@/modules/document-signing/document-signing.verifier.js';
import { buildTestApp } from '../test/support/build-test-app.js';
import { fixedClock } from '../test/support/fixed-clock.js';
import { START } from '../test/support/users.js';
import { createCleanPool } from './support/pg-test-pool.js';

interface Appointment {
  id: string;
  doctor_id: string;
  patient_id: string;
}

const prescription = {
  type: 'simple' as const,
  items: [{ medication: 'Dipirona 1 g', dosage: 'Se dor', instructions: null, quantity: null }],
};
const certificate = { startDate: '2026-11-20', days: 2, includeCid: false, cid: null, note: null };
const declaration = { startsAt: '2026-11-20T11:00:00.000Z', endsAt: '2026-11-20T11:30:00.000Z', note: null };

describe('clinical_documents on PostgreSQL', () => {
  let pool: pg.Pool;
  let service: ClinicalDocumentsService;
  let appointment: Appointment;
  let examId: string;
  let sequence = 0;

  beforeAll(async () => {
    pool = await createCleanPool();
    await runMigrations(pool);
    const db = createDb(pool);
    const clock = fixedClock(START);
    const context = buildTestApp({}, { db, clock });
    await context.modules.seed.service.seed();
    await context.modules.maintenance.run();
    service = new ClinicalDocumentsService(
      new ClinicalDocumentsRepository(db),
      context.modules.notifications.service,
      clock,
      'https://app.saudemais.test',
      new SignatureVerifier([]),
      context.modules.clinicalLists.service,
      context.modules.freeText,
    );
    const completed = await pool.query<Appointment>(
      "select id, doctor_id, patient_id from bookings where kind = 'appointment' and status = 'completed' order by starts_at limit 1",
    );
    const exam = await pool.query<{ id: string }>("select id from bookings where kind = 'exam' limit 1");
    appointment = completed.rows[0] ?? { id: '', doctor_id: '', patient_id: '' };
    examId = exam.rows[0]?.id ?? '';
  });

  afterAll(async () => {
    await pool.end();
  });

  const nextCode = () => `DOC-${String(++sequence).padStart(6, '0')}`;

  const insert = (
    kind: string,
    payload: unknown,
    extra: { code?: string; bookingId?: string; revokedAt?: string | null; revokeReason?: string | null } = {},
  ) =>
    pool.query<{ id: string }>(
      `insert into clinical_documents (booking_id, doctor_id, patient_id, kind, payload, verification_code, locale, issued_at, revoked_at, revoke_reason)
       values ($1, $2, $3, $4, $5, $6, 'pt', now(), $7, $8) returning id`,
      [
        extra.bookingId ?? appointment.id,
        appointment.doctor_id,
        appointment.patient_id,
        kind,
        JSON.stringify(payload),
        extra.code ?? nextCode(),
        extra.revokedAt ?? null,
        extra.revokeReason ?? null,
      ],
    );

  it.each([
    ['prescription', {}],
    ['prescription', { items: 'Dipirona' }],
    ['prescription', { items: [] }],
    ['prescription', { ...prescription, items: Array.from({ length: 21 }, () => prescription.items[0]) }],
    ['prescription', { items: prescription.items }],
    ['prescription', { ...prescription, type: 'controlled' }],
    ['prescription', { ...prescription, patientAddress: 'Rua A, 10' }],
    ['prescription', { ...prescription, type: 'antimicrobial', patientSex: 'female' }],
    ['prescription', { ...prescription, type: 'antimicrobial', patientAge: 1.5, patientSex: 'female' }],
    ['prescription', { ...prescription, type: 'antimicrobial', patientAge: 131, patientSex: 'female' }],
    ['prescription', { ...prescription, type: 'antimicrobial', patientAge: 30, patientSex: 'other' }],
    ['prescription', { ...prescription, type: 'antimicrobial', patientAge: '30', patientSex: 'male' }],
    ['prescription', { ...prescription, type: 'special_control', patientAddress: 'Rua' }],
    ['prescription', { ...prescription, type: 'special_control', patientAddress: 'Rua A, 10', patientAge: 30 }],
    ['certificate', { ...certificate, days: 0 }],
    ['certificate', { ...certificate, days: 91 }],
    ['certificate', { ...certificate, days: 1.5 }],
    ['certificate', { ...certificate, days: '3' }],
    ['certificate', { ...certificate, startDate: 'amanhã' }],
    ['certificate', { ...certificate, includeCid: true }],
    ['certificate', { ...certificate, cid: 'J11' }],
    ['certificate', { ...certificate, includeCid: 'yes' }],
    ['attendance_declaration', { startsAt: declaration.startsAt }],
    ['attendance_declaration', prescription],
  ])('rejects a %s payload %j', async (kind, payload) => {
    await expect(insert(kind, payload)).rejects.toMatchObject({
      code: '23514',
      constraint: 'clinical_documents_payload_check',
    });
  });

  it('accepts each kind with its payload', async () => {
    await insert('prescription', prescription);
    await insert('prescription', { ...prescription, type: 'antimicrobial', patientAge: 30, patientSex: 'male' });
    await insert('prescription', { ...prescription, type: 'special_control', patientAddress: 'Rua A, 10' });
    await insert('certificate', certificate);
    await insert('certificate', { ...certificate, includeCid: true, cid: 'J11' });
    await insert('attendance_declaration', declaration);
  });

  it.each([
    [{ code: 'DOC-12345' }, 'clinical_documents_verification_code_check'],
    [{ code: 'DOC-ABCDEI' }, 'clinical_documents_verification_code_check'],
    [{ revokeReason: 'Erro.' }, 'clinical_documents_revocation_check'],
    [{ revokedAt: '2026-11-20T12:00:00Z' }, 'clinical_documents_revocation_check'],
    [{ revokedAt: '2000-01-01T00:00:00Z', revokeReason: 'Erro.' }, 'clinical_documents_revocation_check'],
    [{ revokedAt: '2099-01-01T00:00:00Z', revokeReason: 'x'.repeat(301) }, 'clinical_documents_revoke_reason_check'],
  ])('rejects %j with %s', async (extra, constraint) => {
    await expect(insert('prescription', prescription, extra)).rejects.toMatchObject({ code: '23514', constraint });
  });

  it('keeps codes unique and documents tied to appointments', async () => {
    const code = nextCode();
    await insert('prescription', prescription, { code });

    await expect(insert('prescription', prescription, { code })).rejects.toMatchObject({
      code: '23505',
      constraint: 'clinical_documents_verification_code_key',
    });
    await expect(insert('prescription', prescription, { bookingId: examId })).rejects.toMatchObject({
      code: '23503',
      constraint: 'clinical_documents_booking_kind_fkey',
    });
  });

  it('allows only one revocation and no other change or deletion', async () => {
    const { rows } = await insert('prescription', prescription);
    const id = rows[0]?.id;

    await expect(
      pool.query(`update clinical_documents set payload = '{"items": []}' where id = $1`, [id]),
    ).rejects.toMatchObject({ code: '23001' });
    await pool.query(`update clinical_documents set revoked_at = now(), revoke_reason = 'Erro.' where id = $1`, [id]);
    await expect(
      pool.query(`update clinical_documents set revoke_reason = 'Outro.' where id = $1`, [id]),
    ).rejects.toMatchObject({ code: '23001' });
    await expect(pool.query('delete from clinical_documents where id = $1', [id])).rejects.toMatchObject({
      code: '23001',
    });
    await expect(pool.query('delete from bookings where id = $1', [appointment.id])).rejects.toMatchObject({
      code: '23001',
    });
  });

  it('issues only up to the cap when two doctors requests race for the last place', async () => {
    const { rows } = await pool.query<{ total: number }>(
      'select count(*)::int as total from clinical_documents where booking_id = $1',
      [appointment.id],
    );
    for (let index = rows[0]?.total ?? 0; index < 19; index++) await insert('attendance_declaration', declaration);
    const actor = { actorId: appointment.doctor_id, ip: null };

    const results = await Promise.allSettled(
      [1, 2].map(() => service.issue(appointment.id, actor, { kind: 'prescription', content: prescription }, 'pt')),
    );

    const total = await pool.query<{ total: number }>(
      'select count(*)::int as total from clinical_documents where booking_id = $1',
      [appointment.id],
    );
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({
      reason: { status: 409, code: 'DOCUMENT_LIMIT' },
    });
    expect(total.rows[0]?.total).toBe(20);
  });
});
