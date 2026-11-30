import { sql } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { UNKNOWN_ID, type Attending } from './support/agenda.js';
import { slot } from './support/bookings.js';
import type { Clinic } from './support/doctors.js';
import { as } from './support/users.js';
import { setupVisitRecords, visitRecordsHelpers } from './support/visit-records.js';

let context: Clinic;
let party: Attending;
let colleague: Attending;
let stranger: string;

const { agenda, visitRecord, editNote, countOf, ...helpers } = visitRecordsHelpers(() => context);

beforeAll(async () => {
  ({ context, party, colleague, stranger } = await setupVisitRecords('versao', 700041));
  await agenda.started(colleague, slot('2026-12-31', '11:00'), slot('2026-11-17', '11:00'));
}, 60_000);

const completed = (body: Record<string, unknown> = {}) => helpers.completed(party, body);

describe('versions and addenda of the clinical note', () => {
  const history = (token: string, id: string) =>
    request(context.app).get(`/api/appointments/${id}/record/history`).set(as(token));
  const addend = (token: string, id: string, text: string) =>
    request(context.app).post(`/api/appointments/${id}/record/addenda`).set(as(token)).send({ text });
  const closeWindow = (id: string) =>
    context.db.execute(sql`
      update booking_events set created_at = created_at - interval '24 hours'
      where booking_id = ${id} and event_type = 'completed'
    `);
  const auditsOf = async (id: string, action: string) =>
    (
      await context.db.execute<{ metadata: Record<string, unknown> }>(
        sql`select metadata from audit_logs where action = ${action} and entity_id = ${id} order by id`,
      )
    ).rows.map((row) => row.metadata);

  it('saves the assessment at completion as version 1', async () => {
    const visit = await completed({ record: { note: { plan: 'Plano', assessment: 'Hipertensão sem controle' } } });

    expect((await visitRecord(party.doctor, visit.id).expect(200)).body).toMatchObject({
      note: { plan: 'Plano', assessment: 'Hipertensão sem controle', version: 1, edited: false },
      addenda: [],
      canEdit: true,
      canAddend: false,
    });
    expect(await auditsOf(visit.id, 'clinical_note.created')).toEqual([{ version: 1 }]);
  });

  it('keeps every edit as a new immutable version and lists them in the audited history', async () => {
    const visit = await completed({ record: { note: { plan: 'Plano inicial' } } });

    const edited = await editNote(party.doctor, visit.id, { assessment: 'Asma leve' }).expect(200);
    const same = await editNote(party.doctor, visit.id, { assessment: 'Asma leve' }).expect(200);
    await editNote(party.doctor, visit.id, { plan: 'Plano revisto' }).expect(200);

    expect(edited.body).toMatchObject({ note: { plan: 'Plano inicial', assessment: 'Asma leve', version: 2, edited: true } });
    expect(same.body).toMatchObject({ note: { version: 2 } });
    expect((await history(colleague.doctor, visit.id).expect(200)).body).toMatchObject({
      versions: [
        { version: 3, plan: 'Plano revisto', assessment: 'Asma leve', author: { id: party.owner.id } },
        { version: 2, plan: 'Plano inicial', assessment: 'Asma leve' },
        { version: 1, plan: 'Plano inicial', assessment: null },
      ],
      addenda: [],
    });
    expect(await auditsOf(visit.id, 'clinical_note.updated')).toEqual([{ version: 2 }, { version: 3 }]);
    expect(await auditsOf(visit.id, 'clinical_note.history_read')).toEqual([{ versions: 3, addenda: 0 }]);
    expect(await countOf('clinical_note_versions', visit.id)).toBe(3);
  });

  it('hides the history from unlinked doctors and patients', async () => {
    const visit = await completed({ record: { note: { plan: 'Plano' } } });

    expect((await history(stranger, visit.id)).status).toBe(404);
    expect((await history(party.patient, visit.id)).status).toBe(403);
    expect((await history(party.doctor, UNKNOWN_ID)).status).toBe(404);
    expect(await auditsOf(visit.id, 'clinical_note.history_read')).toEqual([]);
  });

  it('stops new versions at the limit', async () => {
    const visit = await completed({ record: { note: { plan: 'Versão 1' } } });
    for (let version = 2; version <= 20; version += 1) {
      await editNote(party.doctor, visit.id, { plan: `Versão ${String(version)}` }).expect(200);
    }

    const response = await editNote(party.doctor, visit.id, { plan: 'Versão 21' });

    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({ code: 'NOTE_VERSION_LIMIT' });
    expect((await visitRecord(party.doctor, visit.id).expect(200)).body).toMatchObject({
      note: { plan: 'Versão 20', version: 20 },
      canEdit: false,
      canAddend: true,
    });
    await addend(party.doctor, visit.id, 'Complemento depois da última versão').expect(201);
  });

  it('refuses addenda to a visit without a note and accepts them right at the end of the window', async () => {
    const empty = await completed();
    const visit = await completed({ record: { note: { plan: 'Plano' } } });
    await closeWindow(empty.id);
    await context.db.execute(sql`
      update booking_events set created_at = ${new Date(context.clock.now().getTime() - 24 * 60 * 60 * 1000)}
      where booking_id = ${visit.id} and event_type = 'completed'
    `);

    expect((await addend(party.doctor, empty.id, 'Sem evolução')).body).toMatchObject({ code: 'ADDENDUM_LOCKED' });
    expect((await visitRecord(party.doctor, empty.id).expect(200)).body).toMatchObject({ canAddend: false });
    expect((await editNote(party.doctor, visit.id, { plan: 'No limite' })).body).toMatchObject({ code: 'NOTE_LOCKED' });
    await addend(party.doctor, visit.id, 'No limite').expect(201);
  });

  it('accepts addenda from the attending doctor only after the editing window', async () => {
    const visit = await completed({ record: { note: { plan: 'Plano' } } });
    const open = await agenda.started(party, slot('2026-12-22', '14:00'), slot('2026-11-18', '14:00'));

    expect((await addend(party.doctor, visit.id, 'Cedo demais')).body).toMatchObject({ code: 'ADDENDUM_LOCKED' });
    expect((await addend(party.doctor, open.id, 'Sem conclusão')).body).toMatchObject({ code: 'ADDENDUM_LOCKED' });
    await closeWindow(visit.id);
    expect((await addend(colleague.doctor, visit.id, 'Outro médico')).status).toBe(404);
    expect((await addend(party.patient, visit.id, 'Paciente')).status).toBe(403);
    expect((await addend(party.doctor, visit.id, '   ')).status).toBe(400);
    expect((await addend(party.doctor, visit.id, 'x'.repeat(2001))).status).toBe(400);

    const response = await addend(party.doctor, visit.id, 'Resultado do hemograma normal.').expect(201);

    expect(response.body).toMatchObject({
      note: { plan: 'Plano', version: 1, edited: false },
      addenda: [{ author: { id: party.owner.id, fullName: 'Dra. Registro Teste' }, text: 'Resultado do hemograma normal.' }],
      canEdit: false,
      canAddend: true,
    });
    expect((await editNote(party.doctor, visit.id, { plan: 'Tarde' })).body).toMatchObject({ code: 'NOTE_LOCKED' });
    const [audit] = await auditsOf(visit.id, 'clinical_note.addendum_created');
    expect(audit).toEqual({ addendumId: (response.body as { addenda: { id: string }[] }).addenda[0]?.id });
  });

  it('stops addenda at the limit', async () => {
    const visit = await completed({ record: { note: { plan: 'Plano' } } });
    await closeWindow(visit.id);
    for (let index = 1; index <= 20; index += 1) {
      await addend(party.doctor, visit.id, `Adendo ${String(index)}`).expect(201);
    }

    const response = await addend(party.doctor, visit.id, 'Adendo 21');

    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({ code: 'ADDENDUM_LIMIT' });
    expect((await visitRecord(party.doctor, visit.id).expect(200)).body).toMatchObject({ canAddend: false });
  });

  it('refuses to change or delete saved versions, addenda and the head', async () => {
    const visit = await completed({ record: { note: { plan: 'Plano' } } });
    await editNote(party.doctor, visit.id, { plan: 'Plano 2' }).expect(200);
    await closeWindow(visit.id);
    await addend(party.doctor, visit.id, 'Adendo').expect(201);
    const attempts = [
      sql`update clinical_note_versions set plan = 'Trocado' where booking_id = ${visit.id}`,
      sql`delete from clinical_note_versions where booking_id = ${visit.id}`,
      sql`update clinical_note_addenda set text = 'Trocado' where booking_id = ${visit.id}`,
      sql`delete from clinical_note_addenda where booking_id = ${visit.id}`,
      sql`update clinical_notes set version = 1 where booking_id = ${visit.id}`,
      sql`delete from clinical_notes where booking_id = ${visit.id}`,
      sql`insert into clinical_note_versions (booking_id, version, author_id, plan)
        select id, 4, doctor_id, 'Pulou' from bookings where id = ${visit.id}`,
    ];

    for (const attempt of attempts) await expect(context.db.execute(attempt)).rejects.toThrow();
    expect((await visitRecord(party.doctor, visit.id).expect(200)).body).toMatchObject({
      note: { plan: 'Plano 2', version: 2 },
      addenda: [{ text: 'Adendo' }],
    });
  });
});
