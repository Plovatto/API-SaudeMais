import { describe, expect, it } from 'vitest';
import { QueueAbortedError, QueueFullError, Semaphore } from '@/lib/semaphore.js';

function deferred() {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('Semaphore', () => {
  it('never runs more tasks at once than its limit, even when a slot is handed over', async () => {
    const semaphore = new Semaphore(2);
    let running = 0;
    let peak = 0;
    const gates = Array.from({ length: 5 }, deferred);
    const tasks = gates.map((gate) =>
      semaphore.run(async () => {
        running += 1;
        peak = Math.max(peak, running);
        await gate.promise;
        running -= 1;
      }),
    );

    gates[0]?.resolve();
    await Promise.resolve();
    const late = semaphore.run(() => {
      running += 1;
      peak = Math.max(peak, running);
      running -= 1;
      return Promise.resolve();
    });
    for (const gate of gates) gate.resolve();
    await Promise.all([...tasks, late]);

    expect(peak).toBe(2);
  });

  it('refuses new work once the waiting line is full', async () => {
    const semaphore = new Semaphore(1, 1);
    const gate = deferred();
    const running = semaphore.run(() => gate.promise);
    const waiting = semaphore.run(() => Promise.resolve());

    await expect(semaphore.run(() => Promise.resolve())).rejects.toBeInstanceOf(QueueFullError);
    gate.resolve();
    await Promise.all([running, waiting]);
  });

  it('refuses an owner past its own share without blocking anyone else', async () => {
    const semaphore = new Semaphore(1, 10, 10, 2);
    const gate = deferred();
    const first = semaphore.run(() => gate.promise, { owner: 'mallory' });
    const second = semaphore.run(() => Promise.resolve(), { owner: 'mallory' });

    await expect(semaphore.run(() => Promise.resolve(), { owner: 'mallory' })).rejects.toBeInstanceOf(QueueFullError);
    const other = semaphore.run(() => Promise.resolve('ana'), { owner: 'ana' });
    gate.resolve();
    await Promise.all([first, second]);
    expect(await other).toBe('ana');
    await expect(semaphore.run(() => Promise.resolve('again'), { owner: 'mallory' })).resolves.toBe('again');
  });

  it('serves the waiting owners in turn instead of letting a long line go first', async () => {
    const semaphore = new Semaphore(1);
    const gate = deferred();
    const order: string[] = [];
    const task = (name: string, owner: string) =>
      semaphore.run(() => {
        order.push(name);
        return Promise.resolve();
      }, { owner });
    const running = semaphore.run(() => gate.promise, { owner: 'mallory' });
    const line = [task('m1', 'mallory'), task('m2', 'mallory'), task('m3', 'mallory'), task('a1', 'ana')];

    gate.resolve();
    await Promise.all([running, ...line]);

    expect(order).toEqual(['m1', 'a1', 'm2', 'm3']);
  });

  it('drops an aborted task from the waiting line and frees its place', async () => {
    const semaphore = new Semaphore(1, 1);
    const gate = deferred();
    const running = semaphore.run(() => gate.promise);
    const controller = new AbortController();
    const waiting = semaphore.run(() => Promise.resolve('never'), { signal: controller.signal });

    controller.abort();
    await expect(waiting).rejects.toBeInstanceOf(QueueAbortedError);
    const replacement = semaphore.run(() => Promise.resolve('next'));
    await expect(semaphore.run(() => Promise.resolve())).rejects.toBeInstanceOf(QueueFullError);
    gate.resolve();
    await running;
    expect(await replacement).toBe('next');
    await expect(semaphore.run(() => Promise.resolve(), { signal: controller.signal })).rejects.toBeInstanceOf(
      QueueAbortedError,
    );
  });

  it('serves the priority line first and keeps a room of its own when the other line is full', async () => {
    const semaphore = new Semaphore(1, 1, 1);
    const gate = deferred();
    const order: string[] = [];
    const running = semaphore.run(() => gate.promise);
    const normal = semaphore.run(() => {
      order.push('normal');
      return Promise.resolve();
    });
    await expect(semaphore.run(() => Promise.resolve())).rejects.toBeInstanceOf(QueueFullError);
    const priority = semaphore.run(() => {
      order.push('priority');
      return Promise.resolve();
    }, { priority: true });

    gate.resolve();
    await Promise.all([running, normal, priority]);

    expect(order).toEqual(['priority', 'normal']);
  });
});
