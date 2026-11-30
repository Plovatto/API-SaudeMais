import { sql } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { ensureIcdCatalog } from '@/modules/icd-codes/icd-codes.catalog.js';
import { UNKNOWN_ID, type Attending } from './support/agenda.js';
import type { Clinic } from './support/doctors.js';
import { valueOf } from './support/lab.js';
import { as } from './support/users.js';
import { setupVisitRecords, visitRecordsHelpers } from './support/visit-records.js';

let context: Clinic;
let party: Attending;
let hypertension: string;
let diabetes: string;

const { visitRecord, editNote, countOf, ...helpers } = visitRecordsHelpers(() => context);

beforeAll(async () => {
  ({ context, party } = await setupVisitRecords('diagnostico', 700051));
  await ensureIcdCatalog(context.db, [
    { code: 'E11.9', name: 'Diabetes mellitus não-insulino-dependente - sem complicações' },
    { code: 'I10', name: 'Hipertensão essencial (primária)' },
  ]);
  hypertension = await valueOf<string>(context.db, sql`select id as value from icd_codes where code = 'I10'`);
  diabetes = await valueOf<string>(context.db, sql`select id as value from icd_codes where code = 'E11.9'`);
}, 60_000);

const completed = (body: Record<string, unknown> = {}, status?: number) => helpers.completed(party, body, status);

const history = (id: string) =>
  request(context.app).get(`/api/appointments/${id}/record/history`).set(as(party.doctor));

const problemsOf = async (visitId: string) =>
  (
    await context.db.execute<{ code: string; verification: string; origin_booking_id: string }>(sql`
      select i.code, p.verification, p.origin_booking_id from problems p
      join icd_codes i on i.id = p.icd_code_id
      where p.patient_id = (select patient_id from bookings where id = ${visitId}) and p.removed_at is null
      order by i.code
    `)
  ).rows;

describe('ICD-10 codes of the assessment', () => {
  it('saves the codes with the note and adds the chosen ones to the problem list once', async () => {
    const visit = await completed({
      record: {
        note: {
          assessment: 'Hipertensão sem controle; investigar diabetes.',
          diagnoses: [
            { icdCodeId: hypertension, verification: 'confirmed' },
            { icdCodeId: diabetes, verification: 'hypothesis', addToProblems: false },
          ],
        },
      },
    });

    expect((await visitRecord(party.doctor, visit.id).expect(200)).body).toMatchObject({
      note: {
        assessment: 'Hipertensão sem controle; investigar diabetes.',
        diagnoses: [
          { icd: { id: hypertension, code: 'I10' }, verification: 'confirmed' },
          { icd: { id: diabetes, code: 'E11.9' }, verification: 'hypothesis' },
        ],
      },
    });
    expect(await problemsOf(visit.id)).toEqual([{ code: 'I10', verification: 'confirmed', origin_booking_id: visit.id }]);

    const again = await completed({
      record: { note: { assessment: 'Retorno', diagnoses: [{ icdCodeId: hypertension, verification: 'hypothesis' }] } },
    });
    expect(await problemsOf(again.id)).toHaveLength(1);
  });

  it('keeps the codes when an edit does not send them and versions a change of codes', async () => {
    const visit = await completed({
      record: { note: { assessment: 'Asma', diagnoses: [{ icdCodeId: diabetes, verification: 'hypothesis', addToProblems: false }] } },
    });

    const kept = await editNote(party.doctor, visit.id, { plan: 'Reavaliar' }).expect(200);
    const changed = await editNote(party.doctor, visit.id, {
      diagnoses: [{ icdCodeId: diabetes, verification: 'confirmed', addToProblems: false }],
    }).expect(200);
    const same = await editNote(party.doctor, visit.id, {
      diagnoses: [{ icdCodeId: diabetes, verification: 'confirmed', addToProblems: false }],
    }).expect(200);
    const cleared = await editNote(party.doctor, visit.id, { diagnoses: [] }).expect(200);

    expect(kept.body).toMatchObject({ note: { version: 2, diagnoses: [{ verification: 'hypothesis' }] } });
    expect(changed.body).toMatchObject({ note: { version: 3, diagnoses: [{ verification: 'confirmed' }] } });
    expect(same.body).toMatchObject({ note: { version: 3 } });
    expect(cleared.body).toMatchObject({ note: { version: 4, diagnoses: [] } });
    expect((await history(visit.id).expect(200)).body).toMatchObject({
      versions: [
        { version: 4, diagnoses: [] },
        { version: 3, diagnoses: [{ icd: { code: 'E11.9' }, verification: 'confirmed' }] },
        { version: 2, diagnoses: [{ verification: 'hypothesis' }] },
        { version: 1, diagnoses: [{ verification: 'hypothesis' }] },
      ],
    });
  });

  it('refuses unknown or repeated codes and more than three, saving nothing', async () => {
    const visit = await completed({ record: { note: { plan: 'Plano' } } });
    const send = (diagnoses: unknown) => editNote(party.doctor, visit.id, { diagnoses });

    expect((await send([{ icdCodeId: UNKNOWN_ID, verification: 'confirmed' }])).body).toMatchObject({
      code: 'ICD_CODE_UNAVAILABLE',
    });
    expect((await send([{ icdCodeId: hypertension, verification: 'confirmed' }, { icdCodeId: hypertension, verification: 'hypothesis' }])).status).toBe(400);
    expect((await send([1, 2, 3, 4].map(() => ({ icdCodeId: UNKNOWN_ID, verification: 'confirmed' })))).status).toBe(400);
    expect((await send([{ icdCodeId: hypertension, verification: 'maybe' }])).status).toBe(400);
    expect(await countOf('clinical_note_versions', visit.id)).toBe(1);
  });

  it('adds only new codes of an edit to the problem list', async () => {
    const visit = await completed({
      record: { note: { assessment: 'Hipertensão', diagnoses: [{ icdCodeId: hypertension, verification: 'confirmed', addToProblems: false }] } },
    });

    const edited = await editNote(party.doctor, visit.id, {
      diagnoses: [
        { icdCodeId: hypertension, verification: 'hypothesis' },
        { icdCodeId: diabetes, verification: 'hypothesis' },
      ],
    }).expect(200);

    expect(edited.body).toMatchObject({ note: { version: 2 } });
    expect((await problemsOf(visit.id)).filter((problem) => problem.origin_booking_id === visit.id)).toEqual([
      { code: 'E11.9', verification: 'hypothesis', origin_booking_id: visit.id },
    ]);
  });

  it('refuses an unknown code at completion without completing the visit', async () => {
    const visit = await completed(
      { record: { note: { assessment: 'Asma', diagnoses: [{ icdCodeId: UNKNOWN_ID, verification: 'confirmed' }] } } },
      422,
    );

    expect(await countOf('clinical_note_versions', visit.id)).toBe(0);
  });

  it('refuses diagnoses added to a saved version later', async () => {
    const visit = await completed({ record: { note: { plan: 'Plano' } } });

    await expect(
      context.db.execute(sql`
        insert into clinical_note_diagnoses (booking_id, version, position, icd_code_id, verification)
        values (${visit.id}, 1, 1, ${hypertension}, 'confirmed')
      `),
    ).rejects.toThrow();
  });
});
