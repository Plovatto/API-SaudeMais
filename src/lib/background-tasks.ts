import { logger } from '../config/logger.js';

export class BackgroundTasks {
  private readonly pending = new Set<Promise<void>>();

  run(task: () => Promise<void>, failureMessage: string): void {
    const running = task()
      .catch((err: unknown) => logger.error({ err }, failureMessage))
      .finally(() => this.pending.delete(running));
    this.pending.add(running);
  }

  async settled(): Promise<void> {
    await Promise.all([...this.pending]);
  }
}
