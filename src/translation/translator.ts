import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { Logger } from 'pino';
import type { Env } from '../config/env.js';
import { systemClock, type Clock } from '../lib/clock.js';
import { BergamotTranslator } from './bergamot/bergamot-translator.js';
import { manifestVersion, modelManifest, modelReader, modelsPresent } from './bergamot/model-files.js';
import type { TranslationLanguage } from './languages.js';

export interface Translator {
  readonly version: string;
  translate(
    text: string,
    from: TranslationLanguage,
    to: TranslationLanguage,
    signal?: AbortSignal,
  ): Promise<string | null>;
  close(): Promise<void>;
}

export type TranslatorConfig = Pick<
  Env,
  'TRANSLATION_PROVIDER' | 'TRANSLATION_MODELS_DIR' | 'TRANSLATION_IDLE_UNLOAD_MINUTES'
>;

const BERGAMOT_PACKAGE = '@mkljczk/bergamot-translator';
const require = createRequire(import.meta.url);

export const noneTranslator: Translator = {
  version: 'none',
  translate: () => Promise.resolve(null),
  close: () => Promise.resolve(),
};

function bergamotRuntimeDir(): string {
  return join(dirname(require.resolve(BERGAMOT_PACKAGE)), 'worker');
}

function startBergamotWorker(): Worker {
  return new Worker(new URL('./bergamot/worker.cjs', import.meta.url), {
    workerData: { runtimeDir: bergamotRuntimeDir() },
  });
}

function bergamotVersion(): string {
  const { version } = require(`${BERGAMOT_PACKAGE}/package.json`) as { version: string };
  return version;
}

export function createTranslator(config: TranslatorConfig, logger: Logger, clock: Clock = systemClock): Translator {
  if (config.TRANSLATION_PROVIDER === 'none') return noneTranslator;
  if (config.TRANSLATION_PROVIDER === 'auto' && !modelsPresent(config.TRANSLATION_MODELS_DIR)) {
    logger.info('Translation models not found, translation disabled');
    return noneTranslator;
  }
  return new BergamotTranslator({
    pairs: Object.keys(modelManifest.pairs),
    version: `bergamot-${bergamotVersion()}:${manifestVersion()}`,
    idleUnloadMs: config.TRANSLATION_IDLE_UNLOAD_MINUTES * 60_000,
    logger,
    clock,
    readModel: modelReader(config.TRANSLATION_MODELS_DIR),
    createWorker: startBergamotWorker,
  });
}
