import { setTimeout as sleep } from 'node:timers/promises';
import type { z } from 'zod';
import { MINUTE } from './time.js';

const REQUEST_TIMEOUT = 15_000;
const RETRY_DELAY = 1_000;

export interface IntegrationClientOptions {
  apiUrl: string;
  apiKey: string;
  fetch?: typeof fetch;
  wait?: (ms: number) => Promise<unknown>;
}

export interface DeliveryFailure {
  failed: number | 'network';
  code?: string;
}

function retryDelayOf(response: Response): number {
  const seconds = Number(response.headers.get('retry-after'));
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds * 1000, MINUTE) : MINUTE;
}

export class IntegrationClient {
  private readonly fetch: typeof fetch;
  private readonly wait: (ms: number) => Promise<unknown>;

  constructor(private readonly options: IntegrationClientOptions) {
    this.fetch = options.fetch ?? fetch;
    this.wait = options.wait ?? sleep;
  }

  protected async read<T>(path: string, schema: z.ZodType<T>, label: string): Promise<T> {
    const response = await this.send(path);
    if (!response.ok) throw new Error(`${label} request failed with status ${response.status}`);
    return schema.parse(await response.json());
  }

  protected async deliver<T>(path: string, body: unknown, schema: z.ZodType<T>): Promise<T | DeliveryFailure> {
    let response: Response;
    try {
      response = await this.send(path, { method: 'POST', body: JSON.stringify(body) });
    } catch {
      return { failed: 'network' };
    }
    const payload: unknown = await response.json().catch(() => undefined);
    const receipt = schema.safeParse(payload);
    if (receipt.success && response.ok) return receipt.data;
    if (response.ok) return { failed: response.status, code: 'INVALID_RECEIPT' };
    const code = (payload as { code?: unknown } | undefined)?.code;
    return typeof code === 'string' ? { failed: response.status, code } : { failed: response.status };
  }

  protected async upload(url: string, body: Uint8Array, headers: Record<string, string>): Promise<boolean> {
    try {
      const response = await this.fetch(url, {
        method: 'PUT',
        body,
        headers,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT),
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  private async send(path: string, init: RequestInit = {}): Promise<Response> {
    const request = () =>
      this.fetch(new URL(path, this.options.apiUrl), {
        ...init,
        headers: { 'X-Api-Key': this.options.apiKey, 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT),
      });
    const response = await request().catch(() => undefined);
    if (response && response.status !== 429 && response.status < 500) return response;
    await response?.body?.cancel();
    await this.wait(response?.status === 429 ? retryDelayOf(response) : RETRY_DELAY);
    return request();
  }
}

export const isDeliveryFailure = (value: unknown): value is DeliveryFailure =>
  typeof value === 'object' && value !== null && 'failed' in value;
