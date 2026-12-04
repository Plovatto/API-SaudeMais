import { AsyncLocalStorage } from 'node:async_hooks';

const storage = new AsyncLocalStorage<string>();

export function runWithOwner<T>(owner: string, run: () => T): T {
  return storage.run(owner, run);
}

export function enterOwner(owner: string): void {
  storage.enterWith(owner);
}

export function currentOwner(): string | undefined {
  return storage.getStore();
}
