import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { imagesOf } from '@/lab-simulator/images.js';
import { setupClinic, type Clinic } from './support/doctors.js';
import { insertExam, offerOf } from './support/exams.js';
import { createFakeObjectStorage, type FakeObjectStorage } from './support/fake-object-storage.js';
import { createLabKey, ISSUED_AT, publishResult, valueOf, type Exam } from './support/lab.js';
import { binary } from './support/binary.js';
import { as, createAdmin, createPatient } from './support/users.js';

const SHA = 'a'.repeat(64);
const STORED = { sizeBytes: 1000, contentType: 'image/png' };

let context: Clinic;
let storage: FakeObjectStorage;
let lab: string;
let patient: string;
let imaging: Exam;
let labExam: Exam;
let plain: Exam;

const requestUpload = (examCode: string, body: Record<string, unknown> = {}) =>
  request(context.app)
    .post('/api/integrations/lab/result-images')
    .set('X-Api-Key', lab)
    .send({ examCode, contentType: 'image/png', sizeBytes: 1000, ...body });

const image = (objectKey: string, overrides: Record<string, unknown> = {}) => ({
  objectKey,
  ...STORED,
  sha256: SHA,
  description: 'Ilustração de demonstração de radiografia.',
  ...overrides,
});

const publish = (exam: Exam, body: Record<string, unknown>) =>
  publishResult(context.app, lab, {
    externalId: `LAB-${exam.code}`,
    examCode: exam.code,
    status: 'final',
    issuedAt: ISSUED_AT,
    ...body,
  });

async function upload(examCode: string, stored = STORED) {
  const { objectKey } = (await requestUpload(examCode).expect(200)).body as { objectKey: string };
  storage.objects.set(objectKey, stored);
  return objectKey;
}

const viewResult = (exam: Exam) =>
  request(context.app).get(`/api/patient/exam-results/${exam.id}`).set(as(patient)).expect(200);

beforeAll(async () => {
  storage = createFakeObjectStorage();
  context = await setupClinic({ storage });
  const admin = await createAdmin(context, 'admin.imagens@email.com');
  lab = await createLabKey(context.app, admin);
  patient = await createPatient(context, 'paciente.imagens@email.com');
  const patientId = await valueOf<string>(
    context.db,
    sql`select id as value from users where email = 'paciente.imagens@email.com'`,
  );
  const exam = async (code: string, hour: number) =>
    insertExam(context, {
      patientId,
      ...(await offerOf(context, 'Unidade Central', code)),
      startsAt: new Date(Date.parse('2026-11-18T10:00:00.000Z') + hour * 3_600_000),
      status: 'completed',
    });
  imaging = await exam('raio_x', 0);
  labExam = await exam('hemograma', 1);
  plain = await exam('ultrassom', 2);
}, 60_000);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('lab result images', () => {
  it('hands out a private upload URL under the exam code', async () => {
    const body = (await requestUpload(imaging.code).expect(200)).body as {
      objectKey: string;
      uploadUrl: string;
      headers: unknown;
      expiresAt: string;
    };
    expect(body.objectKey).toMatch(new RegExp(`^exam-results/${imaging.code}/[0-9a-f-]{36}\\.png$`));
    expect(body.uploadUrl).toContain(body.objectKey);
    expect(body.headers).toEqual({ 'Content-Type': 'image/png' });
  });

  it('refuses lab exams, unknown exams, big files, other file types and missing keys', async () => {
    await requestUpload(labExam.code).expect(422);
    await requestUpload('EX-ZZZZZZ').expect(404);
    await requestUpload(imaging.code, { sizeBytes: 3 * 1024 * 1024 }).expect(400);
    await requestUpload(imaging.code, { contentType: 'image/gif' }).expect(400);
    await request(context.app).post('/api/integrations/lab/result-images').send({}).expect(401);
  });

  it('refuses a result that points to a file that was not uploaded, differs or belongs to another exam', async () => {
    const missing = `exam-results/${imaging.code}/00000000-0000-4000-8000-000000000000.png`;
    const refused = await publish(imaging, { report: 'Laudo.', images: [image(missing)] }).expect(422);
    expect(refused.body).toMatchObject({ code: 'IMAGE_NOT_UPLOADED' });
    const wrongSize = await upload(imaging.code, { ...STORED, sizeBytes: 999 });
    await publish(imaging, { report: 'Laudo.', images: [image(wrongSize)] }).expect(422);
    const foreign = await upload(plain.code);
    await publish(imaging, { report: 'Laudo.', images: [image(foreign)] }).expect(422);
  });

  it('refuses images on a lab exam', async () => {
    const key = await upload(imaging.code);
    const items = [{ name: 'Hemoglobina', value: 13.8, flag: 'normal' }];
    await publish(labExam, { items, images: [image(key)] }).expect(422);
  });

  it('publishes the images with the report and shows them to the patient with short-lived URLs', async () => {
    const first = await upload(imaging.code);
    const second = await upload(imaging.code);
    await publish(imaging, { report: 'Laudo com imagens.', images: [image(first), image(second)] }).expect(201);

    const { current } = (await viewResult(imaging)).body as {
      current: { report: string; images: { url: string; description: string; contentType: string }[] };
    };
    expect(current.report).toBe('Laudo com imagens.');
    expect(current.images.map((item) => item.url)).toEqual([
      `https://storage.saudemais.test/${first}?download=1&ttl=300`,
      `https://storage.saudemais.test/${second}?download=1&ttl=300`,
    ]);
    expect(current.images[0]).toMatchObject({ contentType: 'image/png', sizeBytes: 1000 });
    expect(current.images[0]?.description).toMatch(/Ilustração de demonstração/);
  });

  it('puts the images in the pdf and still downloads it when they cannot be fetched', async () => {
    const picture = imagesOf('EX-7F3K2Q', 'densitometria')[0];
    if (!picture) throw new Error('No picture was generated');
    const download = async () =>
      (
        await request(context.app)
          .get(`/api/patient/exam-results/${imaging.id}/pdf`)
          .set(as(patient))
          .buffer(true)
          .parse(binary)
          .expect(200)
      ).body as Buffer;
    const embedded = (pdf: Buffer) => pdf.toString('latin1').split('/Subtype /Image').length - 1;

    vi.stubGlobal('fetch', () => Promise.resolve(new Response(new Uint8Array(picture.data))));
    expect(embedded(await download())).toBe(2);

    vi.stubGlobal('fetch', () => Promise.resolve(new Response('denied', { status: 403 })));
    const withoutImages = await download();
    expect(withoutImages.subarray(0, 5).toString()).toBe('%PDF-');
    expect(embedded(withoutImages)).toBe(0);
  });

  it('lists no images for a result published without them', async () => {
    await publish(plain, { report: 'Sem imagem.' }).expect(201);
    const { current } = (await viewResult(plain)).body as { current: { images: unknown[] } };
    expect(current.images).toEqual([]);
  });
});

describe('lab result images without storage', () => {
  it('answers 503 to an upload request', async () => {
    const bare = await setupClinic();
    const admin = await createAdmin(bare, 'admin.sem.armazenamento@email.com');
    const key = await createLabKey(bare.app, admin);
    const upload503 = await request(bare.app)
      .post('/api/integrations/lab/result-images')
      .set('X-Api-Key', key)
      .send({ examCode: 'EX-7F3K2Q', contentType: 'image/png', sizeBytes: 10 });
    expect(upload503.status).toBe(503);
    expect(upload503.body).toMatchObject({ code: 'IMAGES_UNAVAILABLE' });
  }, 60_000);
});
