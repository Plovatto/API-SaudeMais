import { sql } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { hashedField } from '@/modules/content-translations/content-translations.machine.js';
import { TranslationService, type Translator } from '@/translation/index.js';
import { agendaHelpers, type Attending } from './support/agenda.js';
import { binary } from './support/binary.js';
import { slot } from './support/bookings.js';
import { createDoctor, setupClinic, type Clinic } from './support/doctors.js';
import { insertExam, offerOf } from './support/exams.js';
import { createLabKey, ISSUED_AT, publishResult, rowsOf, valueOf, type Exam } from './support/lab.js';
import { as, createAdmin, createPatient, signUp, START } from './support/users.js';

const translator: Translator = {
  version: 'coverage-test-1',
  translate: (text, _from, to) => Promise.resolve(`[${to}] ${text}`),
  close: () => Promise.resolve(),
};

const ENGLISH = /^\[en\] /;
const REPORT = 'Fígado de dimensões normais e contornos regulares.\n\nImpressão: exame sem alterações.';
const ITEMS = [
  { name: 'Hemoglobina', value: 13.8, unit: 'g/dL', referenceRange: '12,0 a 16,0', flag: 'normal' },
  { name: 'Pesquisa de sangue oculto', value: 'Negativo', unit: null, referenceRange: 'Negativo', flag: 'normal' },
];
const PRESCRIPTION = {
  kind: 'prescription',
  content: {
    items: [{ medication: 'Amoxicilina 500 mg', dosage: 'Tomar uma cápsula a cada oito horas', instructions: 'Tomar depois das refeições.' }],
  },
};

let context: Clinic;
let admin: string;
let patient: string;
let party: Attending;

const translationsOf = (entityId: string) =>
  rowsOf<{ field: string; text: string }>(
    context.db,
    sql`select field, text from content_translations where entity_id = ${entityId} and locale = 'en' order by field`,
  );

const settle = async () => {
  await context.modules.freeText.settled();
  await context.modules.prefill.settled();
};

beforeAll(async () => {
  context = await setupClinic({ translation: new TranslationService(translator) });
  admin = await createAdmin(context, 'admin.cobertura@email.com');
  patient = await createPatient(context, 'paciente.cobertura@email.com');
  const doctor = await createDoctor(context, 'medica.cobertura@email.com', 'Dra. Helena Prado', '700090');
  party = {
    patient: await signUp(context.app, 'documentos.cobertura@email.com', 'Paula Documentos'),
    doctor: doctor.token,
    owner: doctor.doctor,
  };
}, 60_000);

describe('exam results', () => {
  let labExam: Exam;
  let imagingExam: Exam;

  beforeAll(async () => {
    const patientId = await valueOf<string>(
      context.db,
      sql`select id as value from users where email = 'paciente.cobertura@email.com'`,
    );
    const lab = await createLabKey(context.app, admin);
    labExam = await insertExam(context, {
      patientId,
      ...(await offerOf(context, 'Unidade Central', 'hemograma')),
      startsAt: new Date('2026-11-18T12:00:00.000Z'),
      status: 'completed',
    });
    imagingExam = await insertExam(context, {
      patientId,
      ...(await offerOf(context, 'Unidade Central', 'ultrassom')),
      startsAt: new Date('2026-11-19T12:00:00.000Z'),
      status: 'completed',
    });
    const publish = (exam: Exam, body: Record<string, unknown>) =>
      publishResult(context.app, lab, { externalId: `LAB-${exam.code}`, examCode: exam.code, status: 'final', issuedAt: ISSUED_AT, ...body });
    await publish(labExam, { items: ITEMS }).expect(201);
    await publish(imagingExam, { report: REPORT }).expect(201);
  });

  const read = (exam: Exam, language: string) =>
    request(context.app).get(`/api/patient/exam-results/${exam.id}`).set(as(patient)).set('Accept-Language', language).expect(200);

  const resultId = (exam: Exam) =>
    valueOf<string>(context.db, sql`select id as value from exam_results where booking_id = ${exam.id}`);

  it('translates the report of an imaging exam and caches it under the report hash', async () => {
    const english = (await read(imagingExam, 'en')).body as { current: { report: string } };
    const portuguese = (await read(imagingExam, 'pt-BR')).body as { current: { report: string } };
    await settle();

    expect(english.current.report).toMatch(ENGLISH);
    expect(portuguese.current.report).toBe(REPORT);
    expect((await translationsOf(await resultId(imagingExam))).map((row) => row.field)).toEqual([hashedField('report', REPORT)]);
  });

  it('translates text values and text references of lab items and caches each of them', async () => {
    const english = (await read(labExam, 'en')).body as {
      current: { items: { name: string; value: number | string; referenceRange: string | null }[] };
    };
    await settle();

    expect(english.current.items[0]).toMatchObject({ name: 'Hemoglobin', value: 13.8, referenceRange: '12.0 to 16.0' });
    expect(english.current.items[1]?.value).toMatch(ENGLISH);
    expect(english.current.items[1]?.referenceRange).toMatch(ENGLISH);
    const fields = (await translationsOf(await resultId(labExam))).map((row) => row.field);
    expect(fields).toEqual(
      expect.arrayContaining([hashedField('value', 'Negativo'), hashedField('range', 'Negativo')]),
    );
  });

  it('prints the pdf from the translated result', async () => {
    const pdf = await request(context.app)
      .get(`/api/patient/exam-results/${imagingExam.id}/pdf`)
      .set(as(patient))
      .set('Accept-Language', 'en')
      .buffer(true)
      .parse(binary)
      .expect(200);

    expect(pdf.headers['content-type']).toBe('application/pdf');
  });
});

describe('clinical documents', () => {
  const { started } = agendaHelpers(() => context);
  let documentId: string;
  let code: string;

  beforeAll(async () => {
    const appointment = await started(party, slot('2026-12-14', '11:00'), new Date(START.getTime() - 30 * 60_000).toISOString());
    const issued = await request(context.app)
      .post(`/api/doctor/appointments/${appointment.id}/documents`)
      .set(as(party.doctor))
      .set('Accept-Language', 'pt-BR')
      .send(PRESCRIPTION)
      .expect(201);
    ({ id: documentId, verificationCode: code } = issued.body as { id: string; verificationCode: string });
  });

  const verify = async () => (await request(context.app).get(`/api/documents/verify/${code}`).expect(200)).body as unknown;

  it('shows the doctor free text in the reader language and keeps the stored original and its verification', async () => {
    const before = await verify();

    const list = (
      await request(context.app).get('/api/patient/documents').set(as(party.patient)).set('Accept-Language', 'en').expect(200)
    ).body as { items: { id: string; content: { items: { dosage: string; instructions: string | null }[] } }[] };
    await settle();

    const [item] = list.items.find((document) => document.id === documentId)?.content.items ?? [];
    expect(item?.dosage).toMatch(ENGLISH);
    expect(item?.instructions).toMatch(ENGLISH);
    const stored = await valueOf<{ items: { dosage: string }[] }>(
      context.db,
      sql`select payload as value from clinical_documents where id = ${documentId}`,
    );
    expect(stored.items[0]?.dosage).toBe('Tomar uma cápsula a cada oito horas');
    expect(await verify()).toEqual(before);
    expect((await translationsOf(documentId)).map((row) => row.field)).toEqual(
      expect.arrayContaining([
        hashedField('dosage', 'Tomar uma cápsula a cada oito horas'),
        hashedField('instructions', 'Tomar depois das refeições.'),
      ]),
    );
  });

  it('translates the revocation reason for the reader', async () => {
    await request(context.app)
      .post(`/api/doctor/documents/${documentId}/revoke`)
      .set(as(party.doctor))
      .set('Accept-Language', 'pt-BR')
      .send({ reason: 'Dose prescrita com erro de digitação.' })
      .expect(200);

    const list = (
      await request(context.app).get('/api/patient/documents').set(as(party.patient)).set('Accept-Language', 'en').expect(200)
    ).body as { items: { id: string; revokeReason: string | null }[] };

    expect(list.items.find((document) => document.id === documentId)?.revokeReason).toMatch(ENGLISH);
  });
});

describe('medications', () => {
  it('translates the dose like the instructions', async () => {
    await request(context.app)
      .post('/api/patient/health/medications')
      .set(as(patient))
      .set('Accept-Language', 'pt-BR')
      .send({ name: 'Losartana', dose: 'Um comprimido inteiro', instructions: 'Tomar pela manhã com água.' })
      .expect(201);

    const health = (
      await request(context.app).get('/api/patient/health').set(as(patient)).set('Accept-Language', 'en').expect(200)
    ).body as { medications: { name: string; dose: string | null; instructions: string | null }[] };

    const losartan = health.medications.find((medication) => medication.name === 'Losartana');
    expect(losartan?.dose).toMatch(ENGLISH);
    expect(losartan?.instructions).toMatch(ENGLISH);
  });
});

describe('audit log', () => {
  it('translates the notice title kept in the record for the reader', async () => {
    await request(context.app)
      .post('/api/admin/announcements')
      .set(as(admin))
      .set('Accept-Language', 'pt-BR')
      .send({ title: 'Vacinação contra a gripe', body: 'A campanha começa na segunda-feira.', audienceRoles: ['patient'] })
      .expect(201);
    await settle();

    const logs = (language: string) =>
      request(context.app)
        .get('/api/admin/audit-logs')
        .query({ action: 'announcement.created' })
        .set(as(admin))
        .set('Accept-Language', language)
        .expect(200);
    const english = (await logs('en')).body as { items: { metadata: { title: string; severity: string } }[] };
    const portuguese = (await logs('pt-BR')).body as { items: { metadata: { title: string } }[] };

    expect(english.items[0]?.metadata.title).toMatch(ENGLISH);
    expect(english.items[0]?.metadata.severity).toBe('info');
    expect(portuguese.items[0]?.metadata.title).toBe('Vacinação contra a gripe');
  });
});
