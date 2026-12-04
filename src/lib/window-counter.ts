import type { Clock } from './clock.js';
import { LruCache } from './lru-cache.js';

const DEFAULT_MAX_KEYS = 10_000;

export class WindowCounter {
  private readonly hits: LruCache<number[]>;

  constructor(
    private readonly clock: Clock,
    private readonly limit: number,
    private readonly windowMs: number,
    maxKeys = DEFAULT_MAX_KEYS,
  ) {
    this.hits = new LruCache(maxKeys);
  }

  take(key: string): boolean {
    const now = this.clock.now().getTime();
    const recent = (this.hits.get(key) ?? []).filter((at) => at > now - this.windowMs);
    const allowed = recent.length < this.limit;
    if (allowed) recent.push(now);
    this.hits.set(key, recent);
    return allowed;
  }
}
