export class QueueFullError extends Error {
  constructor() {
    super('Too many tasks waiting');
    this.name = 'QueueFullError';
  }
}

export class Semaphore {
  private active = 0;
  private readonly waiting: (() => void)[] = [];
  private readonly priorityWaiting: (() => void)[] = [];

  constructor(
    private readonly limit: number,
    private readonly maxWaiting = Number.POSITIVE_INFINITY,
    private readonly maxPriorityWaiting = maxWaiting,
  ) {}

  async run<T>(task: () => Promise<T>, priority = false): Promise<T> {
    if (this.active < this.limit) {
      this.active += 1;
    } else {
      const line = priority ? this.priorityWaiting : this.waiting;
      if (line.length >= (priority ? this.maxPriorityWaiting : this.maxWaiting)) throw new QueueFullError();
      await new Promise<void>((resolve) => line.push(resolve));
    }
    try {
      return await task();
    } finally {
      const next = this.priorityWaiting.shift() ?? this.waiting.shift();
      if (next) next();
      else this.active -= 1;
    }
  }
}
