export interface WorkerPort {
  postMessage(message: unknown, transfer?: readonly ArrayBuffer[]): void;
  on(event: 'message', listener: (message: unknown) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  on(event: 'exit', listener: (code: number) => void): unknown;
  terminate(): Promise<number>;
  unref?(): void;
}

export type WorkerFactory = () => WorkerPort;

export class WorkerTimeoutError extends Error {
  constructor(name: string, timeoutMs: number) {
    super(`Translation worker call ${name} timed out after ${timeoutMs} ms`);
    this.name = 'WorkerTimeoutError';
  }
}

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface Response {
  id: number;
  result?: unknown;
  error?: { message?: string };
}

function isResponse(message: unknown): message is Response {
  return typeof message === 'object' && message !== null && typeof (message as { id?: unknown }).id === 'number';
}

export class WorkerClient {
  private serial = 0;
  private readonly pending = new Map<number, Pending>();
  private stopped = false;
  private terminated = false;

  constructor(private readonly port: WorkerPort) {
    port.on('message', (message) => this.receive(message));
    port.on('error', (error) => this.stop(error));
    port.on('exit', (code) => this.stop(new Error(`Translation worker exited with code ${code}`)));
    port.unref?.();
  }

  get alive(): boolean {
    return !this.stopped;
  }

  call<T>(name: string, args: unknown[], timeoutMs: number, transfer: readonly ArrayBuffer[] = []): Promise<T> {
    if (this.stopped) return Promise.reject(new Error('Translation worker is not running'));
    const id = ++this.serial;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new WorkerTimeoutError(name, timeoutMs));
      }, timeoutMs);
      this.pending.set(id, { resolve: (value) => resolve(value as T), reject, timer });
      try {
        this.port.postMessage({ id, name, args }, transfer);
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  async terminate(): Promise<void> {
    if (this.terminated) return;
    this.terminated = true;
    if (!this.stopped) this.stop(new Error('Translation worker stopped'));
    await this.port.terminate();
  }

  private receive(message: unknown): void {
    if (!isResponse(message)) return;
    const pending = this.pending.get(message.id);
    if (!pending) return;
    this.pending.delete(message.id);
    clearTimeout(pending.timer);
    if (message.error) pending.reject(new Error(message.error.message ?? 'Translation worker error'));
    else pending.resolve(message.result);
  }

  private stop(reason: Error): void {
    this.stopped = true;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(reason);
    }
    this.pending.clear();
  }
}
