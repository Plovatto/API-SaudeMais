import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import { availableParallelism } from 'node:os';
import { AppError } from '../../lib/app-error.js';
import type { Message } from '../../lib/messages.js';
import { QueueFullError, Semaphore } from '../../lib/semaphore.js';

export const SERVER_BUSY_MESSAGE: Message = {
  pt: 'O servidor está ocupado. Tente de novo em instantes.',
  en: 'The server is busy. Try again in a moment.',
};

const KEY_LENGTH = 64;
const SALT_LENGTH = 16;
const PARAMS = { N: 2 ** 15, r: 8, p: 1 };
const MAX_MEMORY = 64 * 1024 * 1024;
const MAX_WAITING = 50;
const hashing = new Semaphore(Math.max(2, Math.min(availableParallelism(), 4)), MAX_WAITING, MAX_WAITING);

export type HashLane = 'public' | 'trusted';

async function derive(
  password: string,
  salt: Buffer,
  options: ScryptOptions,
  length: number,
  lane: HashLane,
): Promise<Buffer> {
  try {
    return await hashing.run(
      () =>
        new Promise<Buffer>((resolve, reject) => {
          scrypt(password.normalize('NFKC'), salt, length, { ...options, maxmem: MAX_MEMORY }, (error, key) => {
            if (error) reject(error);
            else resolve(key);
          });
        }),
      { priority: lane === 'trusted' },
    );
  } catch (error) {
    if (error instanceof QueueFullError) {
      throw new AppError(503, 'SERVER_BUSY', SERVER_BUSY_MESSAGE);
    }
    throw error;
  }
}

export async function hashPassword(password: string, lane: HashLane = 'public'): Promise<string> {
  const salt = randomBytes(SALT_LENGTH);
  const key = await derive(password, salt, PARAMS, KEY_LENGTH, lane);
  return ['scrypt', PARAMS.N, PARAMS.r, PARAMS.p, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function verifyPassword(password: string, stored: string, lane: HashLane = 'public'): Promise<boolean> {
  const [scheme, n, r, p, salt, key] = stored.split('$');
  if (scheme !== 'scrypt' || !n || !r || !p || !salt || !key) return false;
  const expected = Buffer.from(key, 'base64');
  if (expected.length === 0) return false;
  const actual = await derive(password, Buffer.from(salt, 'base64'), { N: +n, r: +r, p: +p }, expected.length, lane);
  return timingSafeEqual(actual, expected);
}

let placeholderHash: Promise<string> | undefined;

export function placeholderPasswordHash(): Promise<string> {
  placeholderHash ??= hashPassword(randomBytes(16).toString('hex')).catch((error: unknown) => {
    placeholderHash = undefined;
    throw error;
  });
  return placeholderHash;
}

export function unusablePasswordHash(lane: HashLane = 'trusted'): Promise<string> {
  return hashPassword(randomBytes(32).toString('base64url'), lane);
}
