import { spawnSync } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { LabClient } from '@/lab-simulator/client.js';
import { familyOf, imageOf, imagesOf } from '@/lab-simulator/images.js';
import { flagOf, simulationOf } from '@/lab-simulator/models.js';
import { seededRandom } from '@/lab-simulator/random.js';
import { parseSimulatorConfig, simulate, type SimulatorConfig } from '@/lab-simulator/simulator.js';
import { formatReferenceRange } from '@/modules/exam-results/reference-range.js';
import { resultInputSchema, type ResultInput } from '@/modules/lab-integration/lab-integration.model.js';
import { captureLogger } from './support/capture-logger.js';
import { setupClinic, type Clinic } from './support/doctors.js';
import { insertExam, offerOf } from './support/exams.js';
import { as, createAdmin, createPatient, START } from './support/users.js';

const NOW = new Date('2026-11-20T12:00:00.000Z');
const API_KEY = `slab_7f3k2q9a_${'a'.repeat(43)}`;
const ENV = { LAB_API_URL: 'https://api.saudemais.test', LAB_API_KEY: API_KEY };
const IMAGING = ['ultrassom', 'raio_x', 'ultrassom_tireoide', 'ressonancia_joelho', 'eletroencefalograma'];
const entry = (
  examTypeCode: string,
  examCode = 'EX-7F3K2Q',
  kind: 'lab' | 'imaging' = IMAGING.includes(examTypeCode) ? 'imaging' : 'lab',
) => ({
  examCode,
  examTypeCode,
  kind,
  startsAt: '2026-11-19T13:00:00.000Z',
});
const simulated = (examTypeCode: string, examCode?: string, amendChance = 0) =>
  simulationOf(entry(examTypeCode, examCode), NOW, amendChance);

describe('result models', () => {
  const NUMERIC_LAB = [
    'hemograma',
    'glicemia',
    'colesterol',
    'vitamina_d',
    'psa',
    'creatinina',
    'ferritina',
    'transaminases',
  ];

  it.each(NUMERIC_LAB)('fills %s with valid lab items', (code) => {
    const result = simulated(code)?.result;
    expect(resultInputSchema.parse(result)).toEqual(result);
    expect(result).toMatchObject({ externalId: 'SIM-EX-7F3K2Q', examCode: 'EX-7F3K2Q', status: 'final' });
    expect(result?.report).toBeUndefined();
    for (const item of result?.items ?? []) {
      expect(typeof item.value).toBe('number');
      expect(item.unit).toBeTruthy();
      expect(item.referenceRange).toMatch(/\d/);
    }
  });

  it.each(NUMERIC_LAB)('writes the %s references so they read in english too', (code) => {
    for (const item of simulated(code)?.result.items ?? []) {
      const english = formatReferenceRange(item.referenceRange, 'en');
      expect(english, item.referenceRange ?? '').toMatch(/^(?:up to |above )?[\d.,]+(?: to [\d.,]+)?$/);
      expect(formatReferenceRange(english, 'pt')).toBe(item.referenceRange);
    }
  });

  it.each(['urina_tipo_1', 'urocultura', 'papanicolau'])('fills %s with text items a patient can read', (code) => {
    const result = simulated(code)?.result;
    expect(resultInputSchema.parse(result)).toEqual(result);
    expect(result?.items?.some((item) => typeof item.value === 'string')).toBe(true);
    for (const item of result?.items ?? []) expect(item.referenceRange).toBeTruthy();
  });

  it.each(IMAGING)('writes a %s report', (code) => {
    const result = simulated(code)?.result;
    expect(resultInputSchema.parse(result)).toEqual(result);
    expect(result?.items).toBeUndefined();
    expect(result?.report).toMatch(/Achados:\n- [\s\S]+\n\nImpressão: .+\.$/);
  });

  it.each(['lab', 'imaging'] as const)('falls back to a generic %s model for unknown exam types', (kind) => {
    const result = simulationOf(entry('densitometria', undefined, kind), NOW, 0)?.result;
    expect(resultInputSchema.parse(result)).toEqual(result);
    expect(result?.[kind === 'lab' ? 'items' : 'report']).toBeTruthy();
    if (kind === 'imaging') expect(result?.report).toMatch(/^LAUDO DE DENSITOMETRIA/);
  });

  it('follows the exam type kind when the model is of the other kind', () => {
    const result = simulationOf(entry('papanicolau', undefined, 'imaging'), NOW, 0)?.result;
    expect(result?.items).toBeUndefined();
    expect(result?.report).toBeTruthy();
  });

  it('gives the same result to the same exam and varies across exams', () => {
    expect(simulated('hemograma')).toEqual(simulated('hemograma'));
    const codes = Array.from({ length: 60 }, (_, index) => `EX-${String(index).padStart(6, 'A')}`);
    const values = new Set(codes.map((code) => simulated('glicemia', code)?.result.items?.[0]?.value));
    const flags = new Set(codes.map((code) => simulated('glicemia', code)?.result.items?.[0]?.flag));
    expect(values.size).toBeGreaterThan(20);
    expect([...flags].sort()).toEqual(['critical', 'high', 'low', 'normal']);
    const reports = new Set(codes.map((code) => simulated('ultrassom', code)?.result.report));
    expect(reports.size).toBeGreaterThan(1);
  });

  it('holds the result until 1 to 4 hours after the exam and then issues it at the current instant', () => {
    const startsAt = Date.parse(entry('hemograma').startsAt);
    const at = (minutes: number) => new Date(startsAt + minutes * 60_000);
    expect(simulationOf(entry('hemograma'), at(59), 0)).toBeUndefined();
    expect(simulationOf(entry('hemograma'), at(240), 0)?.result.issuedAt).toBe(at(240).toISOString());
    const codes = Array.from({ length: 40 }, (_, index) => `EX-${String(index).padStart(6, 'B')}`);
    const readiness = codes.map((code) =>
      [59, 120, 239].map((minutes) => simulationOf(entry('hemograma', code), at(minutes), 0) !== undefined),
    );
    for (const flags of readiness) expect(flags).toEqual([...flags].sort());
    expect(readiness.some(([, middle]) => middle)).toBe(true);
    expect(readiness.some(([, middle]) => !middle)).toBe(true);
  });

  it('backfills a pending exam with an issue time no later than now', () => {
    const fresh = { ...entry('hemograma'), startsAt: '2026-11-20T11:30:00.000Z' };
    expect(simulationOf(fresh, NOW, 0)).toBeUndefined();
    expect(Date.parse(simulationOf(fresh, NOW, 0, true)?.result.issuedAt ?? '')).toBeLessThanOrEqual(NOW.getTime());
    const issued = Date.parse(simulationOf(entry('hemograma'), NOW, 0, true)?.result.issuedAt ?? '');
    expect(issued).toBeGreaterThan(Date.parse(entry('hemograma').startsAt));
    expect(issued).toBeLessThan(NOW.getTime());
  });

  it('amends only when asked, with the same externalId and different content', () => {
    expect(simulated('hemograma', undefined, 0)?.amendment).toBeUndefined();
    for (const code of ['hemograma', 'raio_x', 'urocultura']) {
      const { result, amendment } = simulated(code, undefined, 1) ?? {};
      expect(resultInputSchema.parse(amendment)).toEqual(amendment);
      expect(amendment).toMatchObject({
        externalId: result?.externalId,
        status: 'amended',
        issuedAt: NOW.toISOString(),
      });
      expect({ ...amendment, status: 'final', issuedAt: result?.issuedAt }).not.toEqual(result);
    }
  });

  it('flags values by the reference range, critical only beyond the critical limits', () => {
    const glucose = { name: 'Glicose', unit: 'mg/dL', decimals: 0, min: 0, max: 0, low: 70, high: 99 };
    const limits = { ...glucose, criticalLow: 50, criticalHigh: 400 };
    const upTo = { name: 'LDL', unit: 'mg/dL', decimals: 0, min: 0, max: 0, high: 129 };
    const above = { name: 'HDL', unit: 'mg/dL', decimals: 0, min: 0, max: 0, low: 40 };
    const flags = (analyte: Parameters<typeof flagOf>[0], values: number[]) =>
      values.map((value) => flagOf(analyte, value));
    expect(flags(glucose, [69.9, 70, 99, 99.1])).toEqual(['low', 'normal', 'normal', 'high']);
    expect(flags(limits, [49.9, 50, 400, 400.1])).toEqual(['critical', 'low', 'high', 'critical']);
    expect(flags(upTo, [129, 130])).toEqual(['normal', 'high']);
    expect(flags(above, [39, 40])).toEqual(['low', 'normal']);
  });
});

describe('lab client', () => {
  const result = simulated('glicemia')?.result as ResultInput;
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
  const receipt = (outcome: string) => ({
    examCode: result.examCode,
    externalId: result.externalId,
    version: 1,
    outcome,
  });

  function clientWith(...responses: (Response | Error)[]) {
    const fetch = vi.fn<typeof globalThis.fetch>();
    for (const response of responses) {
      if (response instanceof Error) fetch.mockRejectedValueOnce(response);
      else fetch.mockResolvedValueOnce(response);
    }
    const wait = vi.fn((_ms: number) => Promise.resolve());
    return { client: new LabClient({ apiUrl: ENV.LAB_API_URL, apiKey: API_KEY, fetch, wait }), fetch, wait };
  }

  it('publishes with the key and reports the outcome', async () => {
    const { client, fetch } = clientWith(json(201, receipt('created')), json(200, receipt('unchanged')));
    expect(await client.publish(result)).toBe('created');
    expect(await client.publish(result)).toBe('unchanged');
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect((url as URL).href).toBe('https://api.saudemais.test/api/integrations/lab/results');
    expect(init).toMatchObject({ method: 'POST', headers: { 'X-Api-Key': API_KEY } });
    expect(JSON.parse(init?.body as string)).toEqual(result);
  });

  it('counts a malformed success response as a failure for that exam', async () => {
    const { client } = clientWith(json(201, { ok: true }), new Response('<html>', { status: 200 }));
    expect(await client.publish(result)).toEqual({ failed: 201, code: 'INVALID_RECEIPT' });
    expect(await client.publish(result)).toEqual({ failed: 200, code: 'INVALID_RECEIPT' });
  });

  it('reports a conflict without retrying', async () => {
    const { client, fetch } = clientWith(json(409, { code: 'RESULT_FINAL', message: 'Já publicado.' }));
    expect(await client.publish(result)).toEqual({ failed: 409, code: 'RESULT_FINAL' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('waits for the rate limit window and tries again once', async () => {
    const { client, fetch, wait } = clientWith(
      json(429, { code: 'TOO_MANY_REQUESTS' }, { 'Retry-After': '12' }),
      json(201, receipt('created')),
    );
    expect(await client.publish(result)).toBe('created');
    expect(wait).toHaveBeenCalledWith(12_000);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('retries once on server and network errors', async () => {
    const recovered = clientWith(json(503, {}), json(201, receipt('created')));
    expect(await recovered.client.publish(result)).toBe('created');
    const down = clientWith(json(500, {}), json(502, { code: 'BAD_GATEWAY' }));
    expect(await down.client.publish(result)).toEqual({ failed: 502, code: 'BAD_GATEWAY' });
    expect(down.fetch).toHaveBeenCalledTimes(2);
    const offline = clientWith(new TypeError('fetch failed'), new TypeError('fetch failed'));
    expect(await offline.client.publish(result)).toEqual({ failed: 'network' });
    expect(offline.fetch).toHaveBeenCalledTimes(2);
  });

  it('reads the worklist and fails when the API refuses it', async () => {
    const worklist = [entry('hemograma')];
    const { client, fetch } = clientWith(json(200, worklist), json(401, { code: 'INVALID_API_KEY' }));
    expect(await client.worklist('2026-11-19')).toEqual(worklist);
    expect((fetch.mock.calls[0]?.[0] as URL).href).toBe(
      'https://api.saudemais.test/api/integrations/lab/worklist?date=2026-11-19',
    );
    await expect(client.worklist('2026-11-19')).rejects.toThrow('status 401');
  });
});

describe('simulator configuration', () => {
  it('defaults to yesterday and today in São Paulo, to no amendments and to no backfill', () => {
    expect(parseSimulatorConfig([], ENV, new Date('2026-11-20T02:30:00.000Z'))).toEqual({
      apiUrl: ENV.LAB_API_URL,
      apiKey: API_KEY,
      dates: ['2026-11-18', '2026-11-19'],
      amendChance: 0,
      backfill: false,
    });
    expect(parseSimulatorConfig(['--date=2026-11-10', '--amend-chance=0.1', '--backfill'], ENV, NOW)).toMatchObject({
      dates: ['2026-11-10'],
      amendChance: 0.1,
      backfill: true,
    });
  });

  it('fails fast on missing or invalid settings', () => {
    expect(() => parseSimulatorConfig([], {}, NOW)).toThrow(/LAB_API_URL[\s\S]*LAB_API_KEY/);
    expect(() => parseSimulatorConfig([], { ...ENV, LAB_API_URL: 'ftp://lab', LAB_API_KEY: 'x' }, NOW)).toThrow(
      /LAB_API_URL: Set the API base URL[\s\S]*LAB_API_KEY: Use the key created/,
    );
    expect(() => parseSimulatorConfig(['--date=2026-13-01'], ENV, NOW)).toThrow(/date/);
    expect(() => parseSimulatorConfig(['--amend-chance=2'], ENV, NOW)).toThrow(/amendChance/);
    expect(() => parseSimulatorConfig(['--dry-run'], ENV, NOW)).toThrow(/dry-run/);
  });

  it('exits with an error from the command line without the settings', () => {
    const run = spawnSync(process.execPath, ['--import', 'tsx', 'src/scripts/lab-simulator.ts'], {
      env: { ...process.env, LAB_API_URL: '', LAB_API_KEY: '' },
      encoding: 'utf8',
    });
    expect(run.status).toBe(1);
    expect(run.stdout).toMatch(/Invalid lab simulator configuration.*LAB_API_URL/);
  });
});

describe('simulate', () => {
  const config: SimulatorConfig = {
    apiUrl: ENV.LAB_API_URL,
    apiKey: API_KEY,
    dates: ['2026-11-19'],
    amendChance: 0,
    backfill: false,
  };
  const clock = { now: () => NOW };

  it('counts each outcome and logs only exam codes', async () => {
    const worklist = [
      entry('hemograma', 'EX-AAAAAA'),
      { ...entry('densitometria', 'EX-BBBBBB'), startsAt: '2026-11-20T11:45:00.000Z' },
      entry('raio_x', 'EX-CCCCCC'),
    ];
    const publish = vi
      .fn<LabClient['publish']>()
      .mockResolvedValueOnce('created')
      .mockResolvedValueOnce({ failed: 409, code: 'RESULT_EXISTS' });
    const { logger, lines } = captureLogger();
    const client = { worklist: vi.fn(() => Promise.resolve(worklist)), publish };

    const tally = await simulate(config, { client, clock, logger });

    expect(tally).toEqual({ created: 1, unchanged: 0, amended: 0, pending: 1, failed: 1 });
    expect(client.worklist).toHaveBeenCalledWith('2026-11-19');
    const logs = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(logs.map(({ msg, ...rest }) => [msg, rest.code ?? rest.created])).toEqual([
      ['Lab result was not published', 'RESULT_EXISTS'],
      ['Lab simulation finished', 1],
    ]);
    expect(logs[0]).toMatchObject({ examCode: 'EX-CCCCCC', failed: 409 });
  });

  it('reads every configured day and publishes a backfilled exam that is not ready yet', async () => {
    const pending = { ...entry('hemograma', 'EX-DDDDDD'), startsAt: '2026-11-20T11:45:00.000Z' };
    const worklist = vi.fn((date: string) => Promise.resolve(date === '2026-11-19' ? [] : [pending]));
    const publish = vi.fn<LabClient['publish']>().mockResolvedValue('created');
    const deps = { client: { worklist, publish }, clock, logger: captureLogger().logger };
    const days = { ...config, dates: ['2026-11-19', '2026-11-20'] };

    expect(await simulate(days, deps)).toMatchObject({ created: 0, pending: 1 });
    expect(worklist.mock.calls.map(([date]) => date)).toEqual(['2026-11-19', '2026-11-20']);
    expect(await simulate({ ...days, backfill: true }, deps)).toMatchObject({ created: 1, pending: 0 });
    expect(publish).toHaveBeenCalledTimes(1);
  });
});

describe('simulator against the API', () => {
  let context: Clinic;
  let server: Server;
  let labConfig: SimulatorConfig;
  let patientId: string;

  beforeAll(async () => {
    context = await setupClinic();
    const admin = await createAdmin(context, 'admin.simulador@email.com');
    await createPatient(context, 'paciente.simulador@email.com');
    patientId =
      (await context.db.execute<{ id: string }>(sql`select id from users where email = 'paciente.simulador@email.com'`))
        .rows[0]?.id ?? '';
    const created = await request(context.app)
      .post('/api/admin/integration-clients')
      .set(as(admin))
      .send({ name: 'Simulador' })
      .expect(201);
    server = context.app.listen(0);
    labConfig = {
      apiUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      apiKey: (created.body as { apiKey: string }).apiKey,
      dates: ['2026-11-19'],
      amendChance: 0,
      backfill: false,
    };
  }, 60_000);

  afterAll(() => new Promise((resolve) => server.close(resolve)));

  const run = (config: SimulatorConfig) =>
    simulate(config, { client: new LabClient(config), clock: context.clock, logger: captureLogger().logger });

  it('publishes yesterday’s worklist once and leaves nothing for a second run', async () => {
    const exams = await Promise.all(
      ['hemograma', 'ultrassom'].map(async (code, index) =>
        insertExam(context, {
          patientId,
          ...(await offerOf(context, 'Unidade Central', code)),
          startsAt: new Date(Date.parse('2026-11-19T12:00:00.000Z') + index * 3_600_000),
        }),
      ),
    );

    expect(await run(labConfig)).toEqual({ created: 2, unchanged: 0, amended: 0, pending: 0, failed: 0 });
    expect(await run(labConfig)).toEqual({ created: 0, unchanged: 0, amended: 0, pending: 0, failed: 0 });

    const stored = await context.db.execute<{
      public_code: string;
      status: string;
      payload: Record<string, unknown>;
    }>(sql`
      select b.public_code, b.status, v.payload from exam_result_versions v
      join exam_results r on r.id = v.result_id join bookings b on b.id = r.booking_id
      where b.id in (${exams[0]?.id}, ${exams[1]?.id}) order by b.starts_at
    `);
    expect(stored.rows.map((row) => [row.public_code, row.status, Object.keys(row.payload)])).toEqual([
      [exams[0]?.code, 'completed', ['items']],
      [exams[1]?.code, 'completed', ['report']],
    ]);
    const resent = simulationOf(
      { examCode: exams[0]?.code ?? '', examTypeCode: 'hemograma', kind: 'lab', startsAt: '2026-11-19T12:00:00.000Z' },
      START,
      0,
    );
    expect(await new LabClient(labConfig).publish(resent?.result as ResultInput)).toBe('unchanged');
  });

  it('amends a freshly published result when the chance hits', async () => {
    await insertExam(context, {
      patientId,
      ...(await offerOf(context, 'Unidade Central', 'raio_x')),
      startsAt: new Date('2026-11-18T15:00:00.000Z'),
    });

    expect(await run({ ...labConfig, dates: ['2026-11-18'], amendChance: 1 })).toEqual({
      created: 1,
      unchanged: 0,
      amended: 1,
      pending: 0,
      failed: 0,
    });
  });
});

describe('demonstration images', () => {
  const PNG_SIGNATURE = '89504e470d0a1a0a';

  it.each(['raio_x', 'raio_x_torax', 'ultrassom_abdome', 'mamografia', 'ressonancia_joelho', 'tomografia_cranio'])(
    'draws a small valid PNG for %s',
    (code) => {
      const generated = imageOf(code, seededRandom(code));
      expect(generated.data.subarray(0, 8).toString('hex')).toBe(PNG_SIGNATURE);
      expect(generated.data.length).toBeLessThan(2 * 1024 * 1024);
      expect(generated.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(generated.description).toMatch(/Ilustração de demonstração/);
    },
  );

  it('draws the same image for the same seed and a different one for another', () => {
    const draw = (seed: string) => imageOf('raio_x', seededRandom(seed)).sha256;
    expect(draw('a')).toBe(draw('a'));
    expect(draw('a')).not.toBe(draw('b'));
  });

  it.each([
    ['eletroencefalograma', 'trace'],
    ['eletrocardiograma', 'trace'],
    ['espirometria', 'trace'],
    ['raio_x_torax', 'xray'],
    ['ultrassom_tireoide', 'ultrasound'],
    ['densitometria', 'slice'],
    ['exame_novo_qualquer', 'slice'],
  ])('draws a picture for every imaging exam: %s uses the %s style', (code, family) => {
    expect(familyOf(code)[1]).toBe(family);
    expect(imageOf(code, seededRandom(code)).data.length).toBeGreaterThan(100);
  });

  it('gives an exam the same one or two pictures every time', () => {
    const first = imagesOf('EX-7F3K2Q', 'raio_x');
    expect(first.length).toBeGreaterThanOrEqual(1);
    expect(first.length).toBeLessThanOrEqual(2);
    expect(imagesOf('EX-7F3K2Q', 'raio_x').map((image) => image.sha256)).toEqual(first.map((image) => image.sha256));
  });
});

describe('simulate with images', () => {
  const imaging = { ...entry('raio_x', 'EX-7F3K2Q'), startsAt: '2026-11-19T13:00:00.000Z' };
  const config: SimulatorConfig = {
    apiUrl: ENV.LAB_API_URL,
    apiKey: API_KEY,
    dates: ['2026-11-19'],
    amendChance: 0,
    backfill: false,
  };
  const uploaded = (examCode: string) => ({
    objectKey: `exam-results/${examCode}/0198f0c0-0000-7000-8000-000000000c01.png`,
    contentType: 'image/png' as const,
    sizeBytes: 10,
    sha256: 'b'.repeat(64),
    description: 'Ilustração de demonstração de radiografia.',
  });

  it('uploads the pictures of an imaging exam and publishes them with the report', async () => {
    const uploadImage = vi.fn((examCode: string) => Promise.resolve(uploaded(examCode)));
    const publish = vi.fn<LabClient['publish']>().mockResolvedValue('created');
    const client = { worklist: vi.fn(() => Promise.resolve([imaging, entry('hemograma', 'EX-HHHHHH')])), publish, uploadImage };

    await simulate(config, { client, clock: { now: () => NOW }, logger: captureLogger().logger });

    const published = publish.mock.calls.map(([result]) => result);
    const withImages = published.find((result) => result.examCode === 'EX-7F3K2Q');
    expect(resultInputSchema.parse(withImages).images?.length).toBeGreaterThan(0);
    expect(published.find((result) => result.examCode === 'EX-HHHHHH')?.images).toBeUndefined();
    expect(uploadImage).toHaveBeenCalledTimes(withImages?.images?.length ?? -1);
  });

  it('publishes without images and stops asking when the API has no storage', async () => {
    const uploadImage = vi.fn(() => Promise.resolve({ failed: 503, code: 'IMAGES_UNAVAILABLE' }));
    const publish = vi.fn<LabClient['publish']>().mockResolvedValue('created');
    const worklist = [imaging, entry('raio_x', 'EX-KKKKKK')];
    const client = { worklist: vi.fn(() => Promise.resolve(worklist)), publish, uploadImage };

    const tally = await simulate(config, { client, clock: { now: () => NOW }, logger: captureLogger().logger });

    expect(tally.created).toBe(2);
    expect(uploadImage).toHaveBeenCalledTimes(1);
    for (const [result] of publish.mock.calls) expect(result.images).toBeUndefined();
  });

  it('uploads through the presigned URL without sending the API key to the bucket', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    fetch
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            objectKey: 'exam-results/EX-7F3K2Q/x.png',
            uploadUrl: 'https://storage.saudemais.test/exam-results/EX-7F3K2Q/x.png?signature=1',
            headers: { 'Content-Type': 'image/png' },
            expiresAt: '2026-11-20T12:10:00.000Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    const client = new LabClient({ apiUrl: ENV.LAB_API_URL, apiKey: API_KEY, fetch, wait: () => Promise.resolve() });
    const generated = imageOf('raio_x', seededRandom('x'));
    if (!generated) throw new Error('No image');

    const outcome = await client.uploadImage('EX-7F3K2Q', generated);

    expect(outcome).toMatchObject({ objectKey: 'exam-results/EX-7F3K2Q/x.png', sizeBytes: generated.data.length });
    const [, put] = fetch.mock.calls[1] ?? [];
    expect(put).toMatchObject({ method: 'PUT', headers: { 'Content-Type': 'image/png' } });
    expect(JSON.stringify(put?.headers)).not.toContain('slab_');
    expect(JSON.parse((fetch.mock.calls[0]?.[1]?.body as string) ?? '{}')).toEqual({
      examCode: 'EX-7F3K2Q',
      contentType: 'image/png',
      sizeBytes: generated.data.length,
    });
  });
});
