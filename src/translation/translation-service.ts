import { LruCache } from '../lib/lru-cache.js';
import { detectLanguage } from './detection/detect-language.js';
import { builtInGlossary, type Glossary } from './glossary/index.js';
import { sha256 } from './hash.js';
import type { TranslationLanguage } from './languages.js';
import { mask, unmask, type MaskOptions } from './masking.js';
import { normalizeForTranslation } from './normalization.js';
import {
  agreeWithForced,
  collapseRepetition,
  forcedReplacements,
  missingTerms,
  substituteUntranslated,
} from './repair.js';
import { joinSentences, splitSentences, type Sentence } from './segments.js';
import type { Translator } from './translator.js';

export interface TranslateOptions {
  target: TranslationLanguage;
  authorLocale?: TranslationLanguage | undefined;
  protectedTerms?: readonly string[] | undefined;
  glossary?: Glossary | undefined;
}

interface ChunkOptions {
  target: TranslationLanguage;
  protectedTerms: readonly string[];
  glossary: Glossary;
}

export interface TranslationOutcome {
  text: string;
  source: TranslationLanguage | null;
  translated: boolean;
}

interface Run {
  language: TranslationLanguage | null;
  sentences: Sentence[];
}

const CACHE_ENTRIES = 2000;
export const MAX_TEXT_LENGTH = 5000;
export const MAX_CHUNK_LENGTH = 400;
export const MAX_SENTENCES = 100;
const DEADLINE_MS = 15_000;

function splitWhitespace(text: string) {
  const leading = /^\s*/u.exec(text)?.[0] ?? '';
  const core = text.slice(leading.length).trimEnd();
  return { leading, core, trailing: text.slice(leading.length + core.length) };
}

function chunks(sentences: readonly Sentence[]): Sentence[][] {
  const result: Sentence[][] = [];
  let current: Sentence[] = [];
  let length = 0;
  for (const sentence of sentences) {
    const size = sentence.text.length + sentence.trailing.length;
    if (current.length > 0 && length + size > MAX_CHUNK_LENGTH) {
      result.push(current);
      current = [];
      length = 0;
    }
    current.push(sentence);
    length += size;
  }
  if (current.length > 0) result.push(current);
  return result;
}

export interface TranslationServiceOptions {
  deadlineMs?: number;
  cacheEntries?: number;
}

export class TranslationService {
  private readonly cache: LruCache<string>;
  private readonly deadlineMs: number;

  constructor(
    private readonly translator: Translator,
    options: TranslationServiceOptions = {},
  ) {
    this.cache = new LruCache<string>(options.cacheEntries ?? CACHE_ENTRIES);
    this.deadlineMs = options.deadlineMs ?? DEADLINE_MS;
  }

  close(): Promise<void> {
    return this.translator.close();
  }

  async translate(text: string, options: TranslateOptions): Promise<TranslationOutcome> {
    if (text.length > MAX_TEXT_LENGTH) return { text, source: null, translated: false };
    const detected = await detectLanguage(text, {
      authorLocale: options.authorLocale,
      protectedTerms: options.protectedTerms,
    });
    if (!detected) return { text, source: null, translated: false };
    const original = { text, source: detected.language, translated: false };
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve(null);
      }, this.deadlineMs);
      timer.unref?.();
    });
    try {
      const output = await Promise.race([this.translateText(text, detected.language, options, controller.signal), expired]);
      return output === null || output === text ? original : { text: output, source: detected.language, translated: true };
    } finally {
      clearTimeout(timer);
    }
  }

  private async translateText(
    text: string,
    language: TranslationLanguage,
    options: TranslateOptions,
    signal: AbortSignal,
  ): Promise<string | null> {
    const runs = await this.runs(text, language, options);
    if (!runs) return null;
    const chunkOptions: ChunkOptions = {
      target: options.target,
      protectedTerms: options.protectedTerms ?? [],
      glossary: options.glossary ?? builtInGlossary,
    };
    let output = '';
    for (const run of runs) {
      for (const chunk of chunks(run.sentences)) {
        const original = joinSentences(chunk);
        if (!run.language || run.language === options.target) {
          output += original;
          continue;
        }
        const result = await this.translateChunk(original, run.language, chunkOptions, signal);
        if (result === null) return null;
        output += result;
      }
    }
    return output;
  }

  private async runs(text: string, documentLanguage: TranslationLanguage, options: TranslateOptions): Promise<Run[] | null> {
    const sentences = splitSentences(text);
    if (sentences.length === 1) return [{ language: documentLanguage, sentences }];
    if (sentences.length > MAX_SENTENCES) return null;
    const runs: Run[] = [];
    let previous: Run | undefined;
    for (const sentence of sentences) {
      const found = await detectLanguage(sentence.text, {
        authorLocale: documentLanguage,
        protectedTerms: options.protectedTerms,
      });
      const language = found?.language ?? previous?.language ?? documentLanguage;
      const continues = previous && previous.language === language && !previous.sentences.at(-1)?.trailing.includes('\n');
      if (previous && continues) previous.sentences.push(sentence);
      else {
        previous = { language, sentences: [sentence] };
        runs.push(previous);
      }
    }
    return runs;
  }

  private cacheKey(text: string, from: TranslationLanguage, { target, protectedTerms, glossary }: ChunkOptions): string {
    const terms = sha256([...protectedTerms].sort().join('\n'));
    return [sha256(text), from, target, this.translator.version, terms, glossary.version].join(':');
  }

  private async translateChunk(
    text: string,
    from: TranslationLanguage,
    options: ChunkOptions,
    signal: AbortSignal,
  ): Promise<string | null> {
    const { leading, core, trailing } = splitWhitespace(text);
    const key = this.cacheKey(core, from, options);
    const cached = this.cache.get(key);
    if (cached !== undefined) return leading + cached + trailing;
    const translated = await this.translateCore(core, from, options, signal);
    if (translated === null) return null;
    this.cache.set(key, translated);
    return leading + translated + trailing;
  }

  private async translateCore(
    text: string,
    from: TranslationLanguage,
    { target: to, protectedTerms, glossary }: ChunkOptions,
    signal: AbortSignal,
  ): Promise<string | null> {
    const source = normalizeForTranslation(text, from);
    const options: MaskOptions = { protectedTerms, languages: { source: from, target: to } };
    const base = await this.engine(source, from, to, options, false, signal);
    if (base === null) return null;
    const missing = missingTerms(source, base, from, to, glossary);
    const substituted = substituteUntranslated(source, base, missing, to);
    let output = substituted.text;
    if (substituted.remaining.length > 0) {
      const forced = forcedReplacements(source, missing, to);
      output = (await this.engine(source, from, to, { ...options, forced }, true, signal)) ?? output;
    }
    return collapseRepetition(source, output);
  }

  private async engine(
    text: string,
    from: TranslationLanguage,
    to: TranslationLanguage,
    options: MaskOptions,
    strict: boolean,
    signal: AbortSignal,
  ): Promise<string | null> {
    if (signal.aborted) return null;
    const masked = mask(text, options);
    if (masked) {
      const output = await this.translator.translate(masked.text, from, to);
      if (signal.aborted) return null;
      if (output === null) return null;
      const restored = unmask(agreeWithForced(output, masked, to), masked);
      if (restored !== null) return restored;
    }
    return strict || signal.aborted ? null : this.translator.translate(text, from, to);
  }
}
