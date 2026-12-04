import { sql } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createSimulatedImageResultsReset } from '@/jobs/simulated-image-results.js';
import { setupClinic, type Clinic } from './support/doctors.js';
import { insertExam, offerOf } from './support/exams.js';
import { createFakeObjectStorage, type FakeObjectStorage } from './support/fake-object-storage.js';
import { samplePng } from './support/sample-image.js';
import { createLabKey, ISSUED_AT, publishResult, rowsOf, valueOf, type Exam } from './support/lab.js';
import { createAdmin, createPatient } from './support/users.js';

const DRAWN = 'Ilustração de demonstração de radiografia, gerada por código; não é um exame real.';
const AI = 'Ilustração de demonstração de radiografia, gerada por inteligência artificial; não é um exame real.';

let context: Clinic;
const PNG = samplePng();
const SECOND_PNG = samplePng('second');
const THIRD_PNG = samplePng('third');

let storage: FakeObjectStorage;
let lab: string;
let drawn: Exam;
let drawnAmongOthers: Exam;
let artificial: Exam;
let manual: Exam;
let plain: Exam;
let attached: Exam;
let labExam: Exam;

const upload = async (exam: Exam, image = PNG) => {
  const response = await request(context.app)
    .post('/api/integrations/lab/result-images')
    .set('X-Api-Key', lab)
    .send({ examCode: exam.code, contentType: 'image/png', sizeBytes: image.sizeBytes })
    .expect(200);
  const { objectKey } = response.body as { objectKey: string };
  storage.put(objectKey, image.contentType, image.data);
  return objectKey;
};

const publish = (exam: Exam, externalId: string, body: Record<string, unknown>) =>
  publishResult(context.app, lab, {
    externalId,
    examCode: exam.code,
    status: 'final',
    issuedAt: ISSUED_AT,
    ...body,
  }).expect(201);

async function publishWithImage(exam: Exam, externalId: string, description: string) {
  const objectKey = await upload(exam);
  await publish(exam, externalId, {
    report: 'Laudo.',
    images: [{ objectKey, contentType: 'image/png', sizeBytes: PNG.sizeBytes, sha256: PNG.sha256, description }],
  });
}

const attach = async (exam: Exam, sha256: string, description: string) => {
  const objectKey = await upload(exam);
  await context.db.execute(sql`
    insert into exam_result_images (result_id, version, position, object_key, content_type, size_bytes, sha256, description)
    select r.id, 1, 0, ${objectKey}, 'image/png', 1000, ${sha256}, ${description}
    from exam_results r join bookings b on b.id = r.booking_id where b.public_code = ${exam.code}
  `);
};

const attachedImages = async () =>
  rowsOf<{ description: string }>(context.db, sql`select description from exam_result_images`);

const resultCodes = async () =>
  (
    await rowsOf<{ code: string }>(
      context.db,
      sql`select b.public_code as code from exam_results r join bookings b on b.id = r.booking_id order by b.public_code`,
    )
  ).map(({ code }) => code);

beforeAll(async () => {
  storage = createFakeObjectStorage();
  context = await setupClinic({ storage });
  const admin = await createAdmin(context, 'admin.limpeza@email.com');
  lab = await createLabKey(context.app, admin);
  await createPatient(context, 'paciente.limpeza@email.com');
  const patientId = await valueOf<string>(
    context.db,
    sql`select id as value from users where email = 'paciente.limpeza@email.com'`,
  );
  const exam = async (code: string, hour: number) =>
    insertExam(context, {
      patientId,
      ...(await offerOf(context, 'Unidade Central', code)),
      startsAt: new Date(Date.parse('2026-11-18T10:00:00.000Z') + hour * 3_600_000),
      status: 'completed',
    });
  drawn = await exam('raio_x', 0);
  drawnAmongOthers = await exam('raio_x', 1);
  artificial = await exam('raio_x', 2);
  manual = await exam('raio_x', 3);
  plain = await exam('ultrassom', 4);
  labExam = await exam('hemograma', 5);
  attached = await exam('raio_x', 6);
  await publishWithImage(drawn, `SIM-${drawn.code}`, DRAWN);
  const second = await upload(drawnAmongOthers, SECOND_PNG);
  const third = await upload(drawnAmongOthers, THIRD_PNG);
  await publish(drawnAmongOthers, `SIM-${drawnAmongOthers.code}`, {
    report: 'Laudo.',
    images: [
      { objectKey: second, contentType: 'image/png', sizeBytes: SECOND_PNG.sizeBytes, sha256: SECOND_PNG.sha256, description: AI },
      { objectKey: third, contentType: 'image/png', sizeBytes: THIRD_PNG.sizeBytes, sha256: THIRD_PNG.sha256, description: DRAWN },
    ],
  });
  await publishWithImage(artificial, `SIM-${artificial.code}`, AI);
  await publishWithImage(manual, `LAB-${manual.code}`, DRAWN);
  await publish(plain, `SIM-${plain.code}`, { report: 'Sem imagem.' });
  await publish(attached, `LAB-${attached.code}`, { report: 'Laudo.' });
  await attach(attached, 'd'.repeat(64), DRAWN);
  await attach(plain, 'e'.repeat(64), AI);
  await publish(labExam, `SIM-${labExam.code}`, { items: [{ name: 'Hemoglobina', value: 13.8, flag: 'normal' }] });
}, 90_000);

describe('simulated image results reset', () => {
  it('only reports what it would delete unless told to apply', async () => {
    const before = await resultCodes();

    const report = await createSimulatedImageResultsReset(context.db).run(false);

    expect(report).toMatchObject({ applied: false, matched: 2, deleted: 0, detachedImages: 1 });
    expect(report.examples.sort()).toEqual([drawn.code, drawnAmongOthers.code].sort());
    expect(await resultCodes()).toEqual(before);
  });

  it('deletes only simulated imaging results with a picture drawn by code, and sends the exam back to the worklist', async () => {
    const report = await createSimulatedImageResultsReset(context.db).run(true);

    expect(report).toMatchObject({ applied: true, matched: 2, deleted: 2, detachedImages: 1 });
    expect(await resultCodes()).toEqual(
      [artificial.code, manual.code, plain.code, labExam.code, attached.code].sort(),
    );
    expect(await attachedImages()).toEqual([{ description: AI }]);
    const worklist = (
      await request(context.app)
        .get('/api/integrations/lab/worklist')
        .query({ date: '2026-11-18' })
        .set('X-Api-Key', lab)
        .expect(200)
    ).body as { examCode: string }[];
    expect(worklist.map((item) => item.examCode).sort()).toEqual([drawn.code, drawnAmongOthers.code].sort());
    expect(worklist.map((item) => item.examCode)).not.toContain(attached.code);
  });

  it('does nothing the second time', async () => {
    expect(await createSimulatedImageResultsReset(context.db).run(true)).toMatchObject({
      matched: 0,
      deleted: 0,
      detachedImages: 0,
    });
  });
});
