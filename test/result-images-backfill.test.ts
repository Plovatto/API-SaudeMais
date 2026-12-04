import { sql } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createResultImagesBackfill } from '@/jobs/result-images.js';
import { setupClinic, type Clinic } from './support/doctors.js';
import { insertExam, offerOf } from './support/exams.js';
import { createFakeObjectStorage, type FakeObjectStorage } from './support/fake-object-storage.js';
import { samplePng } from './support/sample-image.js';
import { createLabKey, ISSUED_AT, publishResult, rowsOf, valueOf, type Exam } from './support/lab.js';
import { as, createAdmin, createPatient } from './support/users.js';

let context: Clinic;
const PNG = samplePng();

let storage: FakeObjectStorage;
let patient: string;
let lab: string;
let bareImaging: Exam;
let labExam: Exam;
let publishedWithImages: Exam;

const put = (key: string, contentType: string, body: Uint8Array) => {
  storage.objects.set(key, { sizeBytes: body.length, contentType });
  return Promise.resolve();
};

const publish = (exam: Exam, body: Record<string, unknown>) =>
  publishResult(context.app, lab, {
    externalId: `LAB-${exam.code}`,
    examCode: exam.code,
    status: 'final',
    issuedAt: ISSUED_AT,
    ...body,
  });

const view = async (exam: Exam) =>
  (
    (await request(context.app).get(`/api/patient/exam-results/${exam.id}`).set(as(patient)).expect(200)).body as {
      current: { images: { url: string; contentType: string; description: string }[] };
    }
  ).current.images;

beforeAll(async () => {
  storage = createFakeObjectStorage();
  context = await setupClinic({ storage });
  const admin = await createAdmin(context, 'admin.preenchimento@email.com');
  lab = await createLabKey(context.app, admin);
  patient = await createPatient(context, 'paciente.preenchimento@email.com');
  const patientId = await valueOf<string>(
    context.db,
    sql`select id as value from users where email = 'paciente.preenchimento@email.com'`,
  );
  const exam = async (code: string, hour: number) =>
    insertExam(context, {
      patientId,
      ...(await offerOf(context, 'Unidade Central', code)),
      startsAt: new Date(Date.parse('2026-11-18T10:00:00.000Z') + hour * 3_600_000),
      status: 'completed',
    });
  bareImaging = await exam('raio_x', 0);
  labExam = await exam('hemograma', 1);
  publishedWithImages = await exam('ultrassom', 2);
  await publish(bareImaging, { report: 'Laudo antigo, sem imagem.' }).expect(201);
  await publish(labExam, { items: [{ name: 'Hemoglobina', value: 13.8, flag: 'normal' }] }).expect(201);
  const upload = (await request(context.app)
    .post('/api/integrations/lab/result-images')
    .set('X-Api-Key', lab)
    .send({ examCode: publishedWithImages.code, contentType: 'image/png', sizeBytes: PNG.sizeBytes })
    .expect(200)) as { body: { objectKey: string } };
  storage.put(upload.body.objectKey, PNG.contentType, PNG.data);
  await publish(publishedWithImages, {
    report: 'Laudo com imagem.',
    images: [
      {
        objectKey: upload.body.objectKey,
        contentType: 'image/png',
        sizeBytes: PNG.sizeBytes,
        sha256: PNG.sha256,
        description: 'Ilustração de demonstração.',
      },
    ],
  }).expect(201);
}, 60_000);

describe('result images backfill', () => {
  it('attaches pictures only to imaging results that have none, without touching the published version', async () => {
    const before = await rowsOf<{ payload: unknown }>(
      context.db,
      sql`select payload from exam_result_versions order by result_id, version`,
    );

    const report = await createResultImagesBackfill(context.db, storage, put).run();

    expect(report.attached).toBeGreaterThanOrEqual(1);
    const images = await view(bareImaging);
    expect(images.length).toBeGreaterThanOrEqual(1);
    expect(images.length).toBeLessThanOrEqual(2);
    for (const image of images) {
      expect(image.contentType).toBe('image/jpeg');
      expect(image.description).toMatch(/Ilustração de demonstração/);
      expect(image.url).toContain(`exam-results/${bareImaging.code}/`);
    }
    expect([...storage.objects.keys()].filter((key) => key.includes(bareImaging.code))).toHaveLength(images.length);
    expect(await view(publishedWithImages)).toHaveLength(1);
    const attachedRows = await rowsOf<{ total: number }>(
      context.db,
      sql`select count(*)::int as total from exam_result_images`,
    );
    expect(attachedRows[0]?.total).toBe(images.length);
    expect(
      await rowsOf(context.db, sql`select payload from exam_result_versions order by result_id, version`),
    ).toEqual(before);
    const lab = (
      (await request(context.app).get(`/api/patient/exam-results/${labExam.id}`).set(as(patient)).expect(200))
        .body as { current: { images: unknown[] } }
    ).current;
    expect(lab.images).toEqual([]);
  });

  it('does nothing the second time', async () => {
    expect(await createResultImagesBackfill(context.db, storage, put).run()).toEqual({ attached: 0 });
  });

  it('refuses to run without image storage', async () => {
    await expect(createResultImagesBackfill(context.db, undefined).run()).rejects.toThrow(/OBJECT_STORAGE/);
  });
});
