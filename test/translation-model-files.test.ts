import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  INTEGRITY_FAILURE_TTL_MS,
  modelReader,
  modelsPresent,
  type ModelManifest,
} from '@/translation/bergamot/model-files.js';
import { createTranslator } from '@/translation/translator.js';
import { captureLogger } from './support/capture-logger.js';
import { fixedClock } from './support/fixed-clock.js';

const contents = { model: 'model-bytes', lex: 'lex-bytes', vocab: 'vocab-bytes' } as const;

function entry(name: string, content: string) {
  return {
    name,
    path: `files/${name}`,
    size: Buffer.byteLength(content),
    sha256: createHash('sha256').update(content).digest('hex'),
  };
}

const manifest: ModelManifest = {
  schema: 1,
  baseUrl: 'https://example.com/',
  pairs: {
    'pt-en': {
      version: '1.0',
      files: {
        model: entry('model.bin', contents.model),
        lex: entry('lex.bin', contents.lex),
        vocab: entry('vocab.spm', contents.vocab),
      },
    },
  },
};

describe('model files', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'translation-models-'));
    mkdirSync(join(dir, 'pt-en'));
    writeFileSync(join(dir, 'pt-en', 'model.bin'), contents.model);
    writeFileSync(join(dir, 'pt-en', 'lex.bin'), contents.lex);
    writeFileSync(join(dir, 'pt-en', 'vocab.spm'), contents.vocab);
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('reads verified files into buffers for the engine', async () => {
    const buffers = await modelReader(dir, manifest)('pt-en');
    expect(Buffer.from(buffers.model).toString()).toBe(contents.model);
    expect(Buffer.from(buffers.shortlist).toString()).toBe(contents.lex);
    expect(buffers.vocabs.map((vocab) => Buffer.from(vocab).toString())).toEqual([contents.vocab]);
  });

  it('rejects a tampered file', async () => {
    writeFileSync(join(dir, 'pt-en', 'lex.bin'), 'lex-bytez');
    await expect(modelReader(dir, manifest)('pt-en')).rejects.toThrow(/lex\.bin does not match the pinned checksum/);
  });

  it('remembers an integrity failure for a while instead of hashing the files on every request', async () => {
    const clock = fixedClock(new Date('2026-11-29T10:00:00Z'));
    const read = modelReader(dir, manifest, clock);
    writeFileSync(join(dir, 'pt-en', 'lex.bin'), 'lex-bytez');
    await expect(read('pt-en')).rejects.toThrow(/checksum/);
    writeFileSync(join(dir, 'pt-en', 'lex.bin'), contents.lex);
    await expect(read('pt-en')).rejects.toThrow(/checksum/);
    clock.advance(INTEGRITY_FAILURE_TTL_MS);
    await expect(read('pt-en')).resolves.toMatchObject({ vocabs: [expect.any(ArrayBuffer)] });
  });

  it('rejects a file longer than pinned', async () => {
    writeFileSync(join(dir, 'pt-en', 'model.bin'), `${contents.model}-extra`);
    await expect(modelReader(dir, manifest)('pt-en')).rejects.toThrow(/model\.bin does not match/);
  });

  it('rejects a missing file and an unknown pair', async () => {
    rmSync(join(dir, 'pt-en', 'vocab.spm'));
    await expect(modelReader(dir, manifest)('pt-en')).rejects.toThrow(/ENOENT/);
    await expect(modelReader(dir, manifest)('pt-es')).rejects.toThrow(/No pinned model for pt-es/);
  });

  it('tells whether every pinned file is present with the expected size', () => {
    expect(modelsPresent(dir, manifest)).toBe(true);
    writeFileSync(join(dir, 'pt-en', 'model.bin'), 'short');
    expect(modelsPresent(dir, manifest)).toBe(false);
    expect(modelsPresent(join(dir, 'missing'), manifest)).toBe(false);
  });

  it('falls back to no translation in auto mode when the models are missing', async () => {
    const { logger, lines } = captureLogger();
    const translator = createTranslator(
      { TRANSLATION_PROVIDER: 'auto', TRANSLATION_MODELS_DIR: join(dir, 'missing'), TRANSLATION_IDLE_UNLOAD_MINUTES: 15 },
      logger,
    );
    expect(translator.version).toBe('none');
    expect(lines.join('')).toContain('Translation models not found');
    await translator.close();
  });
});
