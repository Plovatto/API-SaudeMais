import { createHash } from 'node:crypto';
import { createReadStream, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { systemClock, type Clock } from '../../lib/clock.js';
import rawManifest from './translation-models.manifest.json' with { type: 'json' };

const file = z.object({
  name: z.string().regex(/^[\w.-]+$/),
  path: z.string().min(1),
  size: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

const manifestSchema = z.object({
  schema: z.literal(1),
  baseUrl: z.url({ protocol: /^https$/ }),
  pairs: z.record(
    z.string().regex(/^[a-z]{2}-[a-z]{2}$/),
    z.object({ version: z.string(), files: z.object({ model: file, lex: file, vocab: file }) }),
  ),
});

export type ModelManifest = z.infer<typeof manifestSchema>;

export const modelManifest: ModelManifest = manifestSchema.parse(rawManifest);

export interface ModelBuffers {
  model: ArrayBuffer;
  shortlist: ArrayBuffer;
  vocabs: ArrayBuffer[];
}

export const INTEGRITY_FAILURE_TTL_MS = 10 * 60_000;

function mismatch(expected: z.infer<typeof file>): Error {
  return new Error(`Model file ${expected.name} does not match the pinned checksum`);
}

async function readVerified(path: string, expected: z.infer<typeof file>): Promise<ArrayBuffer> {
  const content = new Uint8Array(expected.size);
  const hash = createHash('sha256');
  let offset = 0;
  for await (const chunk of createReadStream(path) as AsyncIterable<Buffer>) {
    if (offset + chunk.length > expected.size) throw mismatch(expected);
    content.set(chunk, offset);
    hash.update(chunk);
    offset += chunk.length;
  }
  if (offset !== expected.size || hash.digest('hex') !== expected.sha256) throw mismatch(expected);
  return content.buffer;
}

export function modelReader(modelsDir: string, manifest: ModelManifest = modelManifest, clock: Clock = systemClock) {
  const root = resolve(modelsDir);
  const failures = new Map<string, { error: Error; at: number }>();
  return async (pair: string): Promise<ModelBuffers> => {
    const entry = manifest.pairs[pair];
    if (!entry) throw new Error(`No pinned model for ${pair}`);
    const failed = failures.get(pair);
    if (failed && clock.now().getTime() - failed.at < INTEGRITY_FAILURE_TTL_MS) throw failed.error;
    const folder = join(root, pair);
    try {
      const [model, shortlist, vocab] = await Promise.all([
        readVerified(join(folder, entry.files.model.name), entry.files.model),
        readVerified(join(folder, entry.files.lex.name), entry.files.lex),
        readVerified(join(folder, entry.files.vocab.name), entry.files.vocab),
      ]);
      failures.delete(pair);
      return { model, shortlist, vocabs: [vocab] };
    } catch (error) {
      const reason = error instanceof Error ? error : new Error(String(error));
      failures.set(pair, { error: reason, at: clock.now().getTime() });
      throw reason;
    }
  };
}

export function modelsPresent(modelsDir: string, manifest: ModelManifest = modelManifest): boolean {
  const root = resolve(modelsDir);
  return Object.entries(manifest.pairs).every(([pair, entry]) =>
    Object.values(entry.files).every((file) => statSync(join(root, pair, file.name), { throwIfNoEntry: false })?.size === file.size),
  );
}

export function manifestVersion(manifest: ModelManifest = modelManifest): string {
  return Object.entries(manifest.pairs)
    .map(([pair, entry]) => `${pair}@${entry.version}`)
    .join(',');
}
