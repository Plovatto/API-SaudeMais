import { sql } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { ensureIcdCatalog } from '@/modules/icd-codes/icd-codes.catalog.js';
import { UNKNOWN_ID } from './support/agenda.js';
import { createDoctor, setupClinic, type Clinic } from './support/doctors.js';
import { valueOf } from './support/lab.js';
import { insertAppointment, REPORT_PATIENT } from './support/report-bookings.js';
import { as, createAdmin, signUp } from './support/users.js';

interface Entry {
  id: string;
  source: string;
  confirmedBy: { id: string; fullName: string } | null;
  [key: string]: unknown;
}

interface Summary {
  allergies: { state: string; items: Entry[] };
  problems: { confirmed: Entry[]; hypotheses: Entry[] };
  medications: Entry[];
  pending: { examRequests: Entry[]; followUps: Entry[] };
  lastVisit: { appointmentId: string; note: Record<string, string | null> | null; noteHidden: boolean; own: boolean } | null;
}

const DOCTOR = 'Dra. Lista Clínica';
const OTHER = 'Dr. Carlos Mendes';

let context: Clinic;
let patient: string;
let patientId: string;
let otherPatient: string;
let doctor: { token: string; id: string };
let newcomer: { token: string; id: string };
let stranger: string;
let ownVisit: string;
let otherVisit: string;
let hypertension: string;
let diabetes: string;

async function appointment(startsAt: string, status: string, doctorName: string) {
  const result = await insertAppointment(context.db, startsAt, status, { doctor: doctorName });
  const id = (result as { rows: { id?: string }[] }).rows[0]?.id;
  if (!id) throw new Error('The appointment was not inserted');
  return id;
}

const chart = (path = '') => `/api/doctor/patients/${patientId}${path}`;
const get = (token: string, path: string, query: Record<string, string | number> = {}) =>
  request(context.app).get(path).query(query).set(as(token));
const send = (method: 'post' | 'patch' | 'put' | 'delete', token: string, path: string, body?: Record<string, unknown>) =>
  request(context.app)[method](path).set(as(token)).send(body);
const summary = async (token = doctor.token) => (await get(token, chart('/clinical-summary')).expect(200)).body as Summary;
const health = async (token = patient) => (await get(token, '/api/patient/health').expect(200)).body as Summary;

beforeAll(async () => {
  context = await setupClinic();
  patient = context.patient;
  patientId = await valueOf<string>(context.db, sql`select id as value from users where email = ${REPORT_PATIENT}`);
  otherPatient = await signUp(context.app, 'outra.paciente@email.com', 'Outra Paciente');
  const created = await createDoctor(context, 'lista.clinica@email.com', DOCTOR, '77701');
  doctor = { token: created.token, id: created.doctor.id };
  const late = await createDoctor(context, 'lista.nova@email.com', 'Dr. Recém Chegado', '77702');
  newcomer = { token: late.token, id: late.doctor.id };
  stranger = (await createDoctor(context, 'lista.estranho@email.com', 'Dra. Sem Vínculo', '77703')).token;
  otherVisit = await appointment('2026-11-18T13:00:00Z', 'completed', OTHER);
  ownVisit = await appointment('2026-11-10T13:00:00Z', 'completed', DOCTOR);
  await appointment('2026-11-27T13:00:00Z', 'pending', 'Dr. Recém Chegado');
  await context.db.execute(sql`
    insert into clinical_notes (booking_id, chief_complaint, findings, plan, patient_instructions, source_locale)
    values (${otherVisit}, 'Dor no peito', 'Sem alterações', 'Observar', 'Repouso', 'pt')
  `);
  const examTypeId = await valueOf<string>(context.db, sql`select id as value from exam_types order by code limit 1`);
  await context.db.execute(sql`
    insert into exam_requests (booking_id, patient_id, exam_type_id, note) values (${ownVisit}, ${patientId}, ${examTypeId}, null)
  `);
  await context.db.execute(sql`
    insert into follow_up_recommendations (booking_id, patient_id, specialty_id, due_on)
    select id, patient_id, specialty_id, '2026-11-15' from bookings where id = ${ownVisit}
  `);
  await ensureIcdCatalog(context.db, [
    { code: 'E11.9', name: 'Diabetes mellitus não-insulino-dependente - sem complicações' },
    { code: 'I10', name: 'Hipertensão essencial (primária)' },
  ]);
  hypertension = await valueOf<string>(context.db, sql`select id as value from icd_codes where code = 'I10'`);
  diabetes = await valueOf<string>(context.db, sql`select id as value from icd_codes where code = 'E11.9'`);
}, 60_000);

describe('clinical summary', () => {
  it('starts with allergies not informed, the pending items and the last visit', async () => {
    const body = await summary();

    expect(body.allergies).toEqual({ state: 'unknown', items: [] });
    expect(body.problems).toEqual({ confirmed: [], hypotheses: [] });
    expect(body.medications).toEqual([]);
    expect(body.pending.examRequests).toHaveLength(1);
    expect(body.pending.examRequests[0]).toMatchObject({ appointmentId: ownVisit, status: 'requested' });
    expect(body.pending.followUps).toEqual([expect.objectContaining({ dueOn: '2026-11-15', overdue: true })]);
    expect(body.lastVisit).toMatchObject({ appointmentId: otherVisit, own: false, noteHidden: false });
    expect(body.lastVisit?.note).toMatchObject({ chiefComplaint: 'Dor no peito' });
  });

  it('hides other doctors notes and requests from a doctor who has not attended the patient recently', async () => {
    const body = await summary(newcomer.token);

    expect(body.lastVisit).toMatchObject({ appointmentId: otherVisit, note: null, noteHidden: true });
    expect(body.pending).toEqual({ examRequests: [], followUps: [] });
  });

  it('audits the chart read and the note read', async () => {
    const audits = await context.db.execute<{ action: string; metadata: { section?: string } }>(sql`
      select action, metadata from audit_logs where actor_id = ${doctor.id} order by id
    `);

    expect(audits.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ action: 'patient_chart.read', metadata: { section: 'clinical_summary' } }),
        expect.objectContaining({ action: 'clinical_note.read' }),
      ]),
    );
  });

  it('refuses doctors without a care link and other roles', async () => {
    const refused = await get(stranger, chart('/clinical-summary')).expect(403);
    expect(refused.body).toMatchObject({ code: 'FORBIDDEN_NO_LINK' });
    await get(stranger, `/api/doctor/patients/${UNKNOWN_ID}/clinical-summary`).expect(403);
    await get(patient, chart('/clinical-summary')).expect(403);
    await send('post', stranger, chart('/allergies'), { substance: 'Látex', category: 'environment', severity: 'mild' }).expect(403);
    const admin = await createAdmin(context, 'lista.admin@email.com');
    await get(admin, '/api/patient/health').expect(403);
    await get(admin, chart('/clinical-summary')).expect(403);
  });
});

describe('allergies', () => {
  let doctorAllergy: string;
  let reported: string;

  it('records a doctor allergy as confirmed and refuses a duplicate in another case', async () => {
    const response = await send('post', doctor.token, chart('/allergies'), {
      substance: '  Dipirona ',
      category: 'medication',
      severity: 'severe',
      reaction: 'Urticária',
    }).expect(201);
    const body = response.body as Entry;
    doctorAllergy = body.id;

    expect(body).toMatchObject({ substance: 'Dipirona', source: 'doctor', confirmedBy: { id: doctor.id } });
    const duplicate = await send('post', patient, '/api/patient/health/allergies', {
      substance: 'dipirona',
      category: 'medication',
      severity: 'mild',
    }).expect(409);
    expect(duplicate.body).toMatchObject({ code: 'ALLERGY_DUPLICATE' });
  });

  it('keeps a patient report unconfirmed until a doctor confirms it', async () => {
    const created = await send('post', patient, '/api/patient/health/allergies', {
      substance: 'Camarão',
      category: 'food',
      severity: 'moderate',
    }).expect(201);
    reported = (created.body as Entry).id;

    expect(created.body).toMatchObject({ source: 'patient', confirmedBy: null, reaction: null });
    await send('patch', patient, `/api/patient/health/allergies/${reported}`, { reaction: 'Inchaço' }).expect(200);
    const confirmed = await send('post', doctor.token, chart(`/allergies/${reported}/confirm`)).expect(200);
    expect(confirmed.body).toMatchObject({ reaction: 'Inchaço', confirmedBy: { id: doctor.id } });
    const locked = await send('patch', patient, `/api/patient/health/allergies/${reported}`, { severity: 'mild' }).expect(409);
    expect(locked.body).toMatchObject({ code: 'ENTRY_CONFIRMED' });
    await send('delete', patient, `/api/patient/health/allergies/${reported}`).expect(409);
  });

  it('lists severe allergies first for both roles', async () => {
    const body = await summary();
    expect(body.allergies.state).toBe('has_allergies');
    expect(body.allergies.items.map((item) => item.substance)).toEqual(['Dipirona', 'Camarão']);
    expect((await health()).allergies.items).toHaveLength(2);
  });

  it('answers as missing for entries of another patient or unknown ids', async () => {
    await send('patch', otherPatient, `/api/patient/health/allergies/${reported}`, { severity: 'mild' }).expect(404);
    await send('delete', otherPatient, `/api/patient/health/allergies/${doctorAllergy}`).expect(404);
    await send('patch', patient, `/api/patient/health/allergies/${doctorAllergy}`, { severity: 'mild' }).expect(404);
    await send('patch', doctor.token, chart(`/allergies/${UNKNOWN_ID}`), { severity: 'mild' }).expect(404);
    await send('post', doctor.token, chart(`/allergies/${UNKNOWN_ID}/confirm`)).expect(404);
  });

  it('refuses denying allergies while the list has allergies', async () => {
    const refused = await send('put', patient, '/api/patient/health/allergy-status', { status: 'no_known_allergies' }).expect(409);
    expect(refused.body).toMatchObject({ code: 'ALLERGIES_RECORDED' });
  });

  it('removes wrong entries keeping the history and the audit', async () => {
    await send('delete', doctor.token, chart(`/allergies/${doctorAllergy}`)).expect(204);
    await send('delete', doctor.token, chart(`/allergies/${reported}`)).expect(204);
    await send('delete', doctor.token, chart(`/allergies/${reported}`)).expect(404);

    expect((await summary()).allergies).toEqual({ state: 'unknown', items: [] });
    const kept = await context.db.execute<{ total: number }>(
      sql`select count(*)::int as total from allergies where patient_id = ${patientId} and removed_by = ${doctor.id}`,
    );
    expect(kept.rows[0]?.total).toBe(2);
    const audited = await context.db.execute<{ total: number }>(
      sql`select count(*)::int as total from audit_logs where action = 'allergy.removed' and entity_id = ${doctorAllergy}`,
    );
    expect(audited.rows[0]?.total).toBe(1);
  });

  it('lets a substance removed by mistake be recorded again', async () => {
    const again = await send('post', doctor.token, chart('/allergies'), {
      substance: 'Dipirona',
      category: 'medication',
      severity: 'severe',
    }).expect(201);
    await send('delete', doctor.token, chart(`/allergies/${(again.body as Entry).id}`)).expect(204);
  });

  it('records that the patient denies allergies until an allergy is added', async () => {
    const denied = await send('put', patient, '/api/patient/health/allergy-status', { status: 'no_known_allergies' }).expect(200);
    expect(denied.body).toEqual({ state: 'no_known_allergies' });
    expect((await summary()).allergies.state).toBe('no_known_allergies');

    const added = await send('post', doctor.token, chart('/allergies'), {
      substance: 'Látex',
      category: 'environment',
      severity: 'mild',
    }).expect(201);
    expect((await health()).allergies.state).toBe('has_allergies');
    await send('delete', doctor.token, chart(`/allergies/${(added.body as Entry).id}`)).expect(204);
    expect((await health()).allergies.state).toBe('unknown');

    await send('put', doctor.token, chart('/allergy-status'), { status: 'no_known_allergies' }).expect(200);
    const reset = await send('put', doctor.token, chart('/allergy-status'), { status: 'unknown' }).expect(200);
    expect(reset.body).toEqual({ state: 'unknown' });
  });

  it('validates the fields', async () => {
    await send('post', patient, '/api/patient/health/allergies', { substance: ' ', category: 'food', severity: 'mild' }).expect(400);
    await send('post', patient, '/api/patient/health/allergies', { substance: 'Leite', category: 'drink', severity: 'mild' }).expect(400);
    await send('patch', patient, `/api/patient/health/allergies/${reported}`, {}).expect(400);
    await send('put', patient, '/api/patient/health/allergy-status', { status: 'has_allergies' }).expect(400);
  });
});

describe('problems', () => {
  let problem: string;

  it('separates hypotheses from confirmed problems and hides hypotheses from the patient', async () => {
    const created = await send('post', doctor.token, chart('/problems'), {
      icdCodeId: hypertension,
      verification: 'confirmed',
      onsetOn: '2025-03-10',
      originAppointmentId: ownVisit,
    }).expect(201);
    problem = (created.body as Entry).id;
    await send('post', doctor.token, chart('/problems'), { icdCodeId: diabetes, verification: 'hypothesis' }).expect(201);

    expect(created.body).toMatchObject({
      icd: { code: 'I10', system: 'ICD-10' },
      clinicalStatus: 'active',
      originAppointmentId: ownVisit,
      recordedBy: { id: doctor.id },
    });
    const body = await summary();
    expect(body.problems.confirmed.map((item) => (item.icd as { code: string }).code)).toEqual(['I10']);
    expect(body.problems.hypotheses.map((item) => (item.icd as { code: string }).code)).toEqual(['E11.9']);
    const own = (await get(patient, '/api/patient/health').expect(200)).body as { problems: Entry[] };
    expect(own.problems.map((item) => item.id)).toEqual([problem]);
  });

  it('refuses a second active problem with the same code', async () => {
    const duplicate = await send('post', doctor.token, chart('/problems'), { icdCodeId: hypertension, verification: 'hypothesis' }).expect(409);
    expect(duplicate.body).toMatchObject({ code: 'PROBLEM_DUPLICATE' });
  });

  it('refuses unknown codes, future dates and appointments of another doctor', async () => {
    const unknown = await send('post', doctor.token, chart('/problems'), { icdCodeId: UNKNOWN_ID, verification: 'confirmed' }).expect(422);
    expect(unknown.body).toMatchObject({ code: 'ICD_CODE_UNAVAILABLE' });
    const future = await send('post', doctor.token, chart('/problems'), {
      icdCodeId: diabetes,
      verification: 'confirmed',
      onsetOn: '2026-11-21',
    }).expect(422);
    expect(future.body).toMatchObject({ code: 'DATE_IN_FUTURE' });
    const origin = await send('post', doctor.token, chart('/problems'), {
      icdCodeId: diabetes,
      verification: 'confirmed',
      originAppointmentId: otherVisit,
    }).expect(422);
    expect(origin.body).toMatchObject({ code: 'ORIGIN_APPOINTMENT_UNAVAILABLE' });
  });

  it('resolves on today in the clinic time zone and reopens without the date', async () => {
    const resolved = await send('patch', doctor.token, chart(`/problems/${problem}`), { clinicalStatus: 'resolved' }).expect(200);
    expect(resolved.body).toMatchObject({ clinicalStatus: 'resolved', resolvedOn: '2026-11-20' });
    const early = await send('patch', doctor.token, chart(`/problems/${problem}`), { resolvedOn: '2025-01-01' }).expect(422);
    expect(early.body).toMatchObject({ code: 'DATE_ORDER' });

    const listed = await get(doctor.token, chart('/problems'), { status: 'resolved' }).expect(200);
    expect(listed.body).toMatchObject({ total: 1, pageSize: 10 });
    const again = await send('post', doctor.token, chart('/problems'), { icdCodeId: hypertension, verification: 'confirmed' }).expect(201);
    const clash = await send('patch', doctor.token, chart(`/problems/${problem}`), { clinicalStatus: 'active' }).expect(409);
    expect(clash.body).toMatchObject({ code: 'PROBLEM_DUPLICATE' });
    await send('delete', doctor.token, chart(`/problems/${(again.body as Entry).id}`)).expect(204);
    const reopened = await send('patch', doctor.token, chart(`/problems/${problem}`), { clinicalStatus: 'active' }).expect(200);
    expect(reopened.body).toMatchObject({ clinicalStatus: 'active', resolvedOn: null });
    const open = await send('patch', doctor.token, chart(`/problems/${problem}`), { resolvedOn: '2026-11-01' }).expect(422);
    expect(open.body).toMatchObject({ code: 'END_DATE_WITHOUT_CLOSE' });
  });

  it('removes a wrong problem and lets the code be recorded again', async () => {
    await send('delete', doctor.token, chart(`/problems/${problem}`)).expect(204);
    await send('patch', doctor.token, chart(`/problems/${problem}`), { verification: 'hypothesis' }).expect(404);
    await send('post', doctor.token, chart('/problems'), { icdCodeId: hypertension, verification: 'confirmed' }).expect(201);
  });

  it('is only for doctors', async () => {
    await send('post', patient, chart('/problems'), { icdCodeId: hypertension, verification: 'confirmed' }).expect(403);
  });
});

describe('medications', () => {
  let reported: string;

  it('records doctor and patient medications with their sources', async () => {
    const byDoctor = await send('post', doctor.token, chart('/medications'), {
      name: 'Losartana',
      dose: '50 mg',
      instructions: '1 comprimido pela manhã',
      startedOn: '2025-06-01',
    }).expect(201);
    const byPatient = await send('post', patient, '/api/patient/health/medications', { name: 'Vitamina D' }).expect(201);
    reported = (byPatient.body as Entry).id;

    expect(byDoctor.body).toMatchObject({ status: 'in_use', source: 'doctor', dose: '50 mg', stoppedOn: null });
    expect(byPatient.body).toMatchObject({ source: 'patient', confirmedBy: null, dose: null, instructions: null });
    expect((await summary()).medications).toHaveLength(2);
  });

  it('stops a medication on today and keeps it out of the in use list', async () => {
    const stopped = await send('patch', patient, `/api/patient/health/medications/${reported}`, { status: 'stopped' }).expect(200);
    expect(stopped.body).toMatchObject({ status: 'stopped', stoppedOn: '2026-11-20' });

    expect((await health()).medications.map((item) => item.name)).toEqual(['Losartana']);
    const listed = await get(doctor.token, chart('/medications'), { status: 'stopped' }).expect(200);
    expect(listed.body).toMatchObject({ total: 1 });
  });

  it('refuses a stop date before the start date', async () => {
    const refused = await send('patch', patient, `/api/patient/health/medications/${reported}`, {
      startedOn: '2026-11-20',
      stoppedOn: '2026-11-19',
    }).expect(422);
    expect(refused.body).toMatchObject({ code: 'DATE_ORDER' });
    const open = await send('patch', patient, `/api/patient/health/medications/${reported}`, {
      status: 'in_use',
      stoppedOn: '2026-11-19',
    }).expect(422);
    expect(open.body).toMatchObject({ code: 'END_DATE_WITHOUT_CLOSE' });
  });

  it('locks a report after the confirmation and removes it for the doctor', async () => {
    await send('post', doctor.token, chart(`/medications/${reported}/confirm`)).expect(200);
    await send('delete', patient, `/api/patient/health/medications/${reported}`).expect(409);
    await send('delete', doctor.token, chart(`/medications/${reported}`)).expect(204);
    await send('patch', otherPatient, `/api/patient/health/medications/${reported}`, { name: 'X' }).expect(404);
  });
});

describe('data export', () => {
  it('includes the lists with sources and entries removed by mistake', async () => {
    const response = await get(patient, '/api/me/data-export').expect(200);
    const lists = (response.body as { clinicalLists: Record<string, { source?: string; enteredInErrorAt: string | null }[]> })
      .clinicalLists;

    expect(lists.allergies?.some((item) => item.enteredInErrorAt !== null)).toBe(true);
    expect(lists.medications?.map((item) => item.source).sort()).toEqual(['doctor', 'patient']);
    expect(lists.problems?.length).toBeGreaterThan(0);
  });
});
