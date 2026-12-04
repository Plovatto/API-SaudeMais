export class QueueFullError extends Error {
  constructor() {
    super('Too many tasks waiting');
    this.name = 'QueueFullError';
  }
}

export class QueueAbortedError extends Error {
  constructor() {
    super('Task was aborted while waiting');
    this.name = 'QueueAbortedError';
  }
}

export interface RunOptions {
  owner?: string | undefined;
  signal?: AbortSignal | undefined;
}

export class Semaphore {
  private active = 0;
  private waitingCount = 0;
  private readonly lines = new Map<string, (() => void)[]>();
  private readonly held = new Map<string, number>();

  constructor(
    private readonly limit: number,
    private readonly maxWaiting = Number.POSITIVE_INFINITY,
    private readonly maxPerOwner = Number.POSITIVE_INFINITY,
  ) {}

  async run<T>(task: () => Promise<T>, { owner, signal }: RunOptions = {}): Promise<T> {
    if (signal?.aborted) throw new QueueAbortedError();
    const key = owner ?? '';
    if (owner !== undefined && (this.held.get(key) ?? 0) >= this.maxPerOwner) throw new QueueFullError();
    const mustWait = this.active >= this.limit;
    if (mustWait && this.waitingCount >= this.maxWaiting) throw new QueueFullError();
    this.held.set(key, (this.held.get(key) ?? 0) + 1);
    try {
      if (mustWait) await this.wait(key, signal);
      else this.active += 1;
    } catch (error) {
      this.release(key);
      throw error;
    }
    try {
      return await task();
    } finally {
      this.release(key);
      this.handOver();
    }
  }

  private wait(key: string, signal: AbortSignal | undefined): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        const line = this.lines.get(key) ?? [];
        const index = line.indexOf(start);
        if (index < 0) return;
        line.splice(index, 1);
        if (line.length === 0) this.lines.delete(key);
        this.waitingCount -= 1;
        reject(new QueueAbortedError());
      };
      const start = () => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      };
      this.lines.set(key, [...(this.lines.get(key) ?? []), start]);
      this.waitingCount += 1;
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  private release(key: string): void {
    const remaining = (this.held.get(key) ?? 1) - 1;
    if (remaining <= 0) this.held.delete(key);
    else this.held.set(key, remaining);
  }

  private handOver(): void {
    const [key, line] = this.lines.entries().next().value ?? [];
    const next = line?.shift();
    if (key === undefined || !next) {
      this.active -= 1;
      return;
    }
    this.lines.delete(key);
    if (line && line.length > 0) this.lines.set(key, line);
    this.waitingCount -= 1;
    next();
  }
}
