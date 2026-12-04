import type { Logger } from 'pino';
import type { Clock } from '../../lib/clock.js';
import { currentOwner } from '../../lib/request-owner.js';
import { QueueAbortedError, QueueFullError, Semaphore } from '../../lib/semaphore.js';
import type { TranslationLanguage } from '../languages.js';
import type { Translator } from '../translator.js';
import type { ModelBuffers } from './model-files.js';
import { WorkerClient, WorkerTimeoutError, type WorkerFactory } from './worker-client.js';

export type { ModelBuffers };

export interface BergamotOptions {
  pairs: readonly string[];
  version: string;
  idleUnloadMs: number;
  logger: Logger;
  clock: Clock;
  readModel: (pair: string) => Promise<ModelBuffers>;
  createWorker: WorkerFactory;
  callTimeoutMs?: number;
  loadTimeoutMs?: number;
  closeTimeoutMs?: number;
  maxWaiting?: number;
  maxPerOwner?: number;
}

interface TranslationResult {
  target: { text: string };
}

const DEFAULT_CALL_TIMEOUT_MS = 10_000;
const DEFAULT_LOAD_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_WAITING = 200;
const DEFAULT_MAX_PER_OWNER = 60;
const DEFAULT_CLOSE_TIMEOUT_MS = 5_000;

class TranslatorClosedError extends Error {
  constructor() {
    super('Translator is closed');
    this.name = 'TranslatorClosedError';
  }
}

function direction(pair: string) {
  const [from = '', to = ''] = pair.split('-');
  return { from, to };
}

export class BergamotTranslator implements Translator {
  readonly version: string;
  private client: Promise<WorkerClient> | null = null;
  private readonly loaded = new Map<string, number>();
  private readonly semaphore: Semaphore;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly callTimeoutMs: number;
  private readonly loadTimeoutMs: number;
  private closed = false;

  constructor(private readonly options: BergamotOptions) {
    this.version = options.version;
    this.callTimeoutMs = options.callTimeoutMs ?? DEFAULT_CALL_TIMEOUT_MS;
    this.loadTimeoutMs = options.loadTimeoutMs ?? DEFAULT_LOAD_TIMEOUT_MS;
    const maxWaiting = options.maxWaiting ?? DEFAULT_MAX_WAITING;
    this.semaphore = new Semaphore(1, maxWaiting, maxWaiting, options.maxPerOwner ?? DEFAULT_MAX_PER_OWNER);
  }

  async translate(
    text: string,
    from: TranslationLanguage,
    to: TranslationLanguage,
    signal?: AbortSignal,
  ): Promise<string | null> {
    const pair = this.route(from, to);
    if (!pair || this.closed) return null;
    try {
      return await this.semaphore.run(() => this.runOrStop(text, pair), { owner: currentOwner(), signal });
    } catch (error) {
      this.fail(error, from, to);
      return null;
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, this.options.closeTimeoutMs ?? DEFAULT_CLOSE_TIMEOUT_MS);
      timer.unref?.();
    });
    const drained = this.semaphore.run(() => Promise.resolve()).catch(() => undefined);
    await Promise.race([drained, timeout]);
    clearTimeout(timer);
    await this.stopWorker();
  }

  private route(from: TranslationLanguage, to: TranslationLanguage): string | null {
    const pair = `${from}-${to}`;
    return from !== to && this.options.pairs.includes(pair) ? pair : null;
  }

  private async runOrStop(text: string, pair: string): Promise<string> {
    if (this.closed) throw new TranslatorClosedError();
    try {
      return await this.run(text, pair);
    } catch (error) {
      if (error instanceof WorkerTimeoutError || !(await this.workerAlive())) await this.stopWorker();
      throw error;
    }
  }

  private async workerAlive(): Promise<boolean> {
    const current = this.client;
    if (!current) return false;
    return current.then(
      (client) => client.alive,
      () => false,
    );
  }

  private async run(text: string, pair: string): Promise<string> {
    const client = await this.worker();
    await this.ensureLoaded(client, pair);
    this.loaded.set(pair, this.options.clock.now().getTime());
    this.scheduleIdleCheck();
    const [result] = await client.call<TranslationResult[]>(
      'translate',
      [{ models: [direction(pair)], texts: [{ text, html: false, qualityScores: false }] }],
      this.callTimeoutMs,
    );
    if (!result) throw new Error('Translation worker returned no result');
    return result.target.text;
  }

  private async start(): Promise<WorkerClient> {
    const client = new WorkerClient(this.options.createWorker());
    try {
      await client.call('initialize', [{ cacheSize: 0, useNativeIntGemm: false }], this.loadTimeoutMs);
      return client;
    } catch (error) {
      await client.terminate();
      throw error;
    }
  }

  private worker(): Promise<WorkerClient> {
    if (this.closed) return Promise.reject(new TranslatorClosedError());
    if (!this.client) {
      const starting = this.start();
      this.client = starting;
      starting.catch(() => {
        if (this.client !== starting) return;
        this.client = null;
        this.loaded.clear();
      });
    }
    const current = this.client;
    return current.then((client) => {
      if (client.alive) return client;
      if (this.client === current) {
        this.client = null;
        this.loaded.clear();
      }
      return this.worker();
    });
  }

  private async ensureLoaded(client: WorkerClient, pair: string): Promise<void> {
    if (this.loaded.has(pair)) return;
    const buffers = await this.options.readModel(pair);
    await client.call(
      'loadTranslationModel',
      [direction(pair), { ...buffers, config: {} }],
      this.loadTimeoutMs,
      [buffers.model, buffers.shortlist, ...buffers.vocabs],
    );
    this.loaded.set(pair, this.options.clock.now().getTime());
  }

  private scheduleIdleCheck(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    if (this.closed || this.loaded.size === 0) return;
    const oldest = Math.min(...this.loaded.values());
    const wait = Math.max(oldest + this.options.idleUnloadMs - this.options.clock.now().getTime(), 0);
    this.idleTimer = setTimeout(() => void this.unloadIdle(), wait);
    this.idleTimer.unref?.();
  }

  private async unloadIdle(): Promise<void> {
    this.idleTimer = null;
    if (this.closed) return;
    try {
      await this.semaphore.run(() => this.freeIdleModels());
    } catch (error) {
      this.fail(error, null, null);
      if (error instanceof QueueFullError) this.scheduleIdleCheck();
    }
  }

  private async freeIdleModels(): Promise<void> {
    if (this.closed) return;
    const now = this.options.clock.now().getTime();
    const idle = [...this.loaded].filter(([, lastUsed]) => now - lastUsed >= this.options.idleUnloadMs);
    if (idle.length === this.loaded.size) {
      await this.stopWorker();
      this.options.logger.info('Translation models unloaded after idle time');
      return;
    }
    try {
      const client = await this.worker();
      for (const [pair] of idle) {
        await client.call('freeTranslationModel', [direction(pair)], this.callTimeoutMs);
        this.loaded.delete(pair);
      }
    } catch (error) {
      await this.stopWorker();
      throw error;
    }
    this.scheduleIdleCheck();
  }

  private async stopWorker(): Promise<void> {
    const current = this.client;
    this.client = null;
    this.loaded.clear();
    if (!current) return;
    try {
      await current.then(
        (client) => client.terminate(),
        () => undefined,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.options.logger.warn({ translation: { error: message } }, 'Translation worker did not stop cleanly');
    }
  }

  private fail(error: unknown, from: string | null, to: string | null): void {
    const message = error instanceof Error ? error.message : String(error);
    const details = { translation: { from, to, error: message } };
    if (
      error instanceof QueueFullError ||
      error instanceof QueueAbortedError ||
      error instanceof TranslatorClosedError
    ) {
      this.options.logger.info(details, 'Translation skipped');
      return;
    }
    this.options.logger.warn(details, 'Translation engine failed');
  }
}
