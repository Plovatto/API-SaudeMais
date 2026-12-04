import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BergamotTranslator, type ModelBuffers } from '@/translation/bergamot/bergamot-translator.js';
import type { WorkerPort } from '@/translation/bergamot/worker-client.js';
import { createTranslator } from '@/translation/translator.js';
import { runWithOwner } from '@/lib/request-owner.js';
import { captureLogger } from './support/capture-logger.js';
import { fixedClock } from './support/fixed-clock.js';

interface Request {
  id: number;
  name: string;
  args: unknown[];
}

class FakeWorker extends EventEmitter implements WorkerPort {
  readonly calls: Request[] = [];
  terminated = false;
  unreferenced = false;
  hang = false;
  failTranslate = false;
  failFree = false;
  throwOnPost = false;

  constructor(private readonly dieOn: string | null = null) {
    super();
  }

  postMessage(message: unknown): void {
    const request = message as Request;
    if (this.throwOnPost) throw new Error('could not clone message');
    this.calls.push(request);
    if (request.name === this.dieOn) {
      queueMicrotask(() => this.emit('exit', 1));
      return;
    }
    if (this.hang) return;
    queueMicrotask(() => {
      if ((request.name === 'translate' && this.failTranslate) || (request.name === 'freeTranslationModel' && this.failFree)) {
        this.emit('message', { id: request.id, error: { message: 'boom' } });
        return;
      }
      const result =
        request.name === 'translate'
          ? (request.args[0] as { texts: { text: string }[] }).texts.map(({ text }) => ({ target: { text: `T(${text})` } }))
          : undefined;
      this.emit('message', { id: request.id, result });
    });
  }

  terminate(): Promise<number> {
    this.terminated = true;
    this.emit('exit', 0);
    return Promise.resolve(0);
  }

  unref(): void {
    this.unreferenced = true;
  }

  names(): string[] {
    return this.calls.map((call) => call.name);
  }
}

const buffers = (): ModelBuffers => ({
  model: new ArrayBuffer(8),
  shortlist: new ArrayBuffer(8),
  vocabs: [new ArrayBuffer(8)],
});

interface SetupOptions {
  readModel?: (pair: string) => Promise<ModelBuffers>;
  callTimeoutMs?: number;
  firstWorkerDiesOn?: string;
  maxWaiting?: number;
  maxPerOwner?: number;
  pairs?: string[];
}

function setup(overrides: SetupOptions = {}) {
  const workers: FakeWorker[] = [];
  const clock = fixedClock(new Date('2026-11-29T10:00:00Z'));
  const { logger, lines } = captureLogger();
  const readModel = vi.fn(overrides.readModel ?? ((_pair: string) => Promise.resolve(buffers())));
  const translator = new BergamotTranslator({
    pairs: overrides.pairs ?? ['pt-en', 'en-pt'],
    version: 'test',
    idleUnloadMs: 15 * 60_000,
    callTimeoutMs: overrides.callTimeoutMs ?? 10_000,
    ...(overrides.maxWaiting === undefined ? {} : { maxWaiting: overrides.maxWaiting }),
    ...(overrides.maxPerOwner === undefined ? {} : { maxPerOwner: overrides.maxPerOwner }),
    logger,
    clock,
    readModel,
    createWorker: () => {
      const worker = new FakeWorker(workers.length === 0 ? (overrides.firstWorkerDiesOn ?? null) : null);
      workers.push(worker);
      return worker;
    },
  });
  return { translator, workers, clock, lines, readModel };
}

describe('BergamotTranslator', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts no worker and loads no model until the first translation', async () => {
    const { translator, workers, readModel } = setup();
    expect(workers).toHaveLength(0);
    expect(await translator.translate('Olá', 'pt', 'en')).toBe('T(Olá)');
    expect(workers).toHaveLength(1);
    expect(readModel).toHaveBeenCalledWith('pt-en');
    expect(workers[0]?.names()).toEqual(['initialize', 'loadTranslationModel', 'translate']);
    expect(workers[0]?.unreferenced).toBe(true);
  });

  it('reuses a loaded direction and loads the other one only when asked', async () => {
    const { translator, workers, readModel } = setup();
    await translator.translate('Olá', 'pt', 'en');
    expect(await translator.translate('Olá de novo', 'pt', 'en')).toBe('T(Olá de novo)');
    expect(readModel.mock.calls.map(([pair]) => pair)).toEqual(['pt-en']);
    expect(await translator.translate('Hello', 'en', 'pt')).toBe('T(Hello)');
    expect(readModel.mock.calls.map(([pair]) => pair)).toEqual(['pt-en', 'en-pt']);
    const last = workers[0]?.calls.at(-1);
    expect(last?.args[0]).toMatchObject({ models: [{ from: 'en', to: 'pt' }] });
  });

  it('returns null for the same language or a direction without a model', async () => {
    const { translator, workers } = setup({ pairs: ['pt-en'] });
    expect(await translator.translate('Hello', 'en', 'en')).toBeNull();
    expect(await translator.translate('Hello', 'en', 'pt')).toBeNull();
    expect(workers).toHaveLength(0);
  });

  it('logs and returns null when the model files cannot be read, without leaking the text', async () => {
    const { translator, lines } = setup({ readModel: () => Promise.reject(new Error('missing file')) });
    expect(await translator.translate('Dor no peito', 'pt', 'en')).toBeNull();
    expect(lines.join('')).toContain('missing file');
    expect(lines.join('')).not.toContain('Dor no peito');
  });

  it('returns null when the engine reports an error', async () => {
    const { translator, workers } = setup();
    await translator.translate('a', 'pt', 'en');
    const worker = workers[0];
    if (!worker) throw new Error('Expected a worker');
    worker.failTranslate = true;
    expect(await translator.translate('b', 'pt', 'en')).toBeNull();
  });

  it('gives up after the timeout, restarts the worker and answers later calls', async () => {
    const { translator, workers } = setup({ callTimeoutMs: 10_000 });
    await translator.translate('a', 'pt', 'en');
    const first = workers[0];
    if (!first) throw new Error('Expected a worker');
    first.hang = true;
    const pending = translator.translate('b', 'pt', 'en');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await pending).toBeNull();
    expect(first.terminated).toBe(true);
    expect(await translator.translate('c', 'pt', 'en')).toBe('T(c)');
    expect(workers).toHaveLength(2);
  });

  it('frees idle directions and stops the worker once nothing is in use', async () => {
    const { translator, workers, clock } = setup();
    await translator.translate('a', 'pt', 'en');
    clock.advance(10 * 60_000);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    await translator.translate('b', 'en', 'pt');
    clock.advance(6 * 60_000);
    await vi.advanceTimersByTimeAsync(6 * 60_000);
    const worker = workers[0];
    expect(worker?.calls.filter((call) => call.name === 'freeTranslationModel').map((call) => call.args[0])).toEqual([
      { from: 'pt', to: 'en' },
    ]);
    expect(worker?.terminated).toBe(false);
    clock.advance(15 * 60_000);
    await vi.advanceTimersByTimeAsync(15 * 60_000);
    expect(worker?.terminated).toBe(true);
    expect(await translator.translate('c', 'en', 'pt')).toBe('T(c)');
    expect(workers).toHaveLength(2);
  });

  it('discards a worker that dies while starting and starts a new one on the next call', async () => {
    const { translator, workers, lines } = setup({ firstWorkerDiesOn: 'initialize' });
    expect(await translator.translate('a', 'pt', 'en')).toBeNull();
    expect(workers[0]?.terminated).toBe(true);
    expect(lines.join('')).toContain('exited with code 1');
    expect(await translator.translate('b', 'pt', 'en')).toBe('T(b)');
    expect(workers).toHaveLength(2);
  });

  it('answers null when the worker exits with a call in flight and recovers on the next call', async () => {
    const { translator, workers } = setup({ firstWorkerDiesOn: 'translate' });
    expect(await translator.translate('a', 'pt', 'en')).toBeNull();
    expect(await translator.translate('b', 'pt', 'en')).toBe('T(b)');
    expect(workers).toHaveLength(2);
    expect(workers[1]?.names()).toEqual(['initialize', 'loadTranslationModel', 'translate']);
  });

  it('stops a timed-out worker before the next queued call runs', async () => {
    const { translator, workers } = setup({ callTimeoutMs: 1_000 });
    await translator.translate('a', 'pt', 'en');
    const first = workers[0];
    if (!first) throw new Error('Expected a worker');
    first.hang = true;
    const stuck = translator.translate('b', 'pt', 'en');
    const queued = translator.translate('c', 'pt', 'en');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await stuck).toBeNull();
    expect(await queued).toBe('T(c)');
    expect(first.calls.filter((call) => call.name === 'translate')).toHaveLength(2);
    expect(workers).toHaveLength(2);
  });

  it('rejects a call whose message cannot be posted without leaving it pending', async () => {
    const { translator, workers, lines } = setup();
    await translator.translate('a', 'pt', 'en');
    const worker = workers[0];
    if (!worker) throw new Error('Expected a worker');
    worker.throwOnPost = true;
    expect(await translator.translate('b', 'pt', 'en')).toBeNull();
    expect(lines.join('')).toContain('could not clone message');
    worker.throwOnPost = false;
    expect(await translator.translate('c', 'pt', 'en')).toBe('T(c)');
  });

  it('stops the worker when freeing an idle direction fails', async () => {
    const { translator, workers, clock } = setup();
    await translator.translate('a', 'pt', 'en');
    clock.advance(10 * 60_000);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    await translator.translate('b', 'en', 'pt');
    const worker = workers[0];
    if (!worker) throw new Error('Expected a worker');
    worker.failFree = true;
    clock.advance(6 * 60_000);
    await vi.advanceTimersByTimeAsync(6 * 60_000);
    expect(worker.terminated).toBe(true);
  });

  it('answers null and never starts a worker again after close, even from the idle check', async () => {
    const { translator, workers, clock } = setup();
    await translator.translate('a', 'pt', 'en');
    await translator.close();
    expect(await translator.translate('b', 'pt', 'en')).toBeNull();
    clock.advance(30 * 60_000);
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(workers).toHaveLength(1);
  });

  it('waits for the call in flight before stopping on close', async () => {
    const { translator, workers } = setup();
    await translator.translate('a', 'pt', 'en');
    const pending = translator.translate('b', 'pt', 'en');
    await translator.close();
    expect(await pending).toBe('T(b)');
    expect(workers[0]?.terminated).toBe(true);
  });

  it('logs a busy idle check at info and checks again later', async () => {
    const { translator, workers, clock, lines } = setup({ maxWaiting: 0, callTimeoutMs: 60 * 60_000 });
    await translator.translate('a', 'pt', 'en');
    const worker = workers[0];
    if (!worker) throw new Error('Expected a worker');
    worker.hang = true;
    void translator.translate('b', 'pt', 'en');
    clock.advance(15 * 60_000);
    await vi.advanceTimersByTimeAsync(15 * 60_000);
    const skipped = lines.map((line) => JSON.parse(line) as { level: number; msg: string }).filter((entry) => entry.msg === 'Translation skipped');
    expect(skipped.length).toBeGreaterThan(0);
    expect(skipped.every((entry) => entry.level === 30)).toBe(true);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
  });

  it('refuses a user who fills their share of the queue but keeps serving the others', async () => {
    const { translator, workers, lines } = setup({ maxPerOwner: 2, callTimeoutMs: 1000 });
    await translator.translate('warm', 'pt', 'en');
    const worker = workers[0];
    if (!worker) throw new Error('Expected a worker');
    worker.hang = true;
    const flood = ['m0', 'm1', 'm2', 'm3'].map((text) => runWithOwner('mallory', () => translator.translate(text, 'pt', 'en')));
    const other = runWithOwner('ana', () => translator.translate('a', 'pt', 'en'));
    const settled = Symbol('settled');

    expect(await Promise.race([flood[2], flood[3], other.then(() => settled)])).toBeNull();
    expect(await Promise.race([other.then(() => settled), Promise.resolve('waiting')])).toBe('waiting');
    expect(lines.join('')).toContain('Translation skipped');

    await vi.advanceTimersByTimeAsync(5000);
    await Promise.allSettled([...flood, other]);
  });

  it('removes a translation from the queue when its signal aborts', async () => {
    const { translator, workers } = setup({ callTimeoutMs: 1000 });
    await translator.translate('warm', 'pt', 'en');
    const worker = workers[0];
    if (!worker) throw new Error('Expected a worker');
    worker.hang = true;
    const running = translator.translate('busy', 'pt', 'en');
    const controller = new AbortController();
    const waiting = translator.translate('queued', 'pt', 'en', controller.signal);

    controller.abort();

    expect(await waiting).toBeNull();
    expect(worker.calls.filter((call) => call.name === 'translate')).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(5000);
    await Promise.allSettled([running]);
  });

  it('stops the worker on close', async () => {
    const { translator, workers } = setup();
    await translator.translate('a', 'pt', 'en');
    await translator.close();
    expect(workers[0]?.terminated).toBe(true);
  });
});

describe('createTranslator', () => {
  const config = { TRANSLATION_MODELS_DIR: 'translation-models', TRANSLATION_IDLE_UNLOAD_MINUTES: 15 };

  it('keeps the original text with the none provider', async () => {
    const translator = createTranslator({ ...config, TRANSLATION_PROVIDER: 'none' }, captureLogger().logger);
    expect(translator.version).toBe('none');
    expect(await translator.translate('Olá', 'pt', 'en')).toBeNull();
    await translator.close();
  });

  it('creates the bergamot provider lazily, versioned by the pinned models', async () => {
    const translator = createTranslator({ ...config, TRANSLATION_PROVIDER: 'bergamot' }, captureLogger().logger);
    expect(translator.version).toMatch(/^bergamot-0\.4\.16:pt-en@2\.0,en-pt@2\.1$/);
    await translator.close();
  });
});
