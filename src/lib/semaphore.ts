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
  priority?: boolean | undefined;
  owner?: string | undefined;
  signal?: AbortSignal | undefined;
}

class WaitingLines {
  private readonly lines = new Map<string, (() => void)[]>();
  count = 0;

  add(key: string, start: () => void): () => boolean {
    this.lines.set(key, [...(this.lines.get(key) ?? []), start]);
    this.count += 1;
    return () => {
      const line = this.lines.get(key) ?? [];
      const index = line.indexOf(start);
      if (index < 0) return false;
      line.splice(index, 1);
      if (line.length === 0) this.lines.delete(key);
      this.count -= 1;
      return true;
    };
  }

  take(): (() => void) | undefined {
    const [key, line] = this.lines.entries().next().value ?? [];
    const next = line?.shift();
    if (key === undefined || !next) return undefined;
    this.lines.delete(key);
    if (line && line.length > 0) this.lines.set(key, line);
    this.count -= 1;
    return next;
  }
}

export class Semaphore {
  private active = 0;
  private readonly waiting = new WaitingLines();
  private readonly priorityWaiting = new WaitingLines();
  private readonly held = new Map<string, number>();

  constructor(
    private readonly limit: number,
    private readonly maxWaiting = Number.POSITIVE_INFINITY,
    private readonly maxPriorityWaiting = maxWaiting,
    private readonly maxPerOwner = Number.POSITIVE_INFINITY,
  ) {}

  async run<T>(task: () => Promise<T>, { priority = false, owner, signal }: RunOptions = {}): Promise<T> {
    if (signal?.aborted) throw new QueueAbortedError();
    const key = owner ?? '';
    if (owner !== undefined && (this.held.get(key) ?? 0) >= this.maxPerOwner) throw new QueueFullError();
    const mustWait = this.active >= this.limit;
    const line = priority ? this.priorityWaiting : this.waiting;
    if (mustWait && line.count >= (priority ? this.maxPriorityWaiting : this.maxWaiting)) throw new QueueFullError();
    this.held.set(key, (this.held.get(key) ?? 0) + 1);
    try {
      if (mustWait) await this.wait(line, key, signal);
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

  private wait(line: WaitingLines, key: string, signal: AbortSignal | undefined): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        if (remove()) reject(new QueueAbortedError());
      };
      const remove = line.add(key, () => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      });
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  private release(key: string): void {
    const remaining = (this.held.get(key) ?? 1) - 1;
    if (remaining <= 0) this.held.delete(key);
    else this.held.set(key, remaining);
  }

  private handOver(): void {
    const next = this.priorityWaiting.take() ?? this.waiting.take();
    if (next) next();
    else this.active -= 1;
  }
}
