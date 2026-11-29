import { logger } from '../../config/logger.js';
import type { Clock } from '../../lib/clock.js';
import {
  builtInGlossary,
  mergeGlossary,
  type Glossary,
  type GlossaryEntry,
  type GlossarySource,
} from '../../translation/index.js';
import type { GlossaryTerms } from './translation-glossary.model.js';
import type { GlossarySnapshot, StoredEntry, TranslationGlossaryRepository } from './translation-glossary.repository.js';

const CHECK_INTERVAL_MS = 10_000;
const FIRST_LOAD_RETRY_MS = 1_000;

export const toGlossaryTerms = (entry: GlossaryEntry): GlossaryTerms => ({
  pt: [...entry.pt],
  en: [...entry.en],
  es: [...entry.es],
});

export function toGlossaryEntry(terms: GlossaryTerms | null): GlossaryEntry | null {
  const [pt, ...ptRest] = terms?.pt ?? [];
  const [en, ...enRest] = terms?.en ?? [];
  const [es, ...esRest] = terms?.es ?? [];
  return pt && en && es ? { pt: [pt, ...ptRest], en: [en, ...enRest], es: [es, ...esRest] } : null;
}

export function mergedGlossary(entries: readonly StoredEntry[]): Glossary {
  return mergeGlossary(
    entries.map(({ builtInKey, active, terms }) => ({ builtInKey, active, terms: toGlossaryEntry(terms) })),
  );
}

export class GlossaryStore implements GlossarySource {
  private glossary: Glossary = builtInGlossary;
  private fingerprint: string | null = null;
  private checkedAt = Number.NEGATIVE_INFINITY;
  private generation = 0;
  private installed = 0;
  private checking: Promise<void> | null = null;

  constructor(
    private readonly repository: TranslationGlossaryRepository,
    private readonly clock: Clock,
    private readonly intervalMs = CHECK_INTERVAL_MS,
  ) {}

  async current(): Promise<Glossary> {
    const interval = this.fingerprint === null ? Math.min(FIRST_LOAD_RETRY_MS, this.intervalMs) : this.intervalMs;
    const due = this.clock.now().getTime() - this.checkedAt >= interval;
    if (!due) return this.glossary;
    const check = this.check();
    if (this.fingerprint === null) await check;
    return this.glossary;
  }

  async reload(): Promise<void> {
    try {
      await this.load();
    } catch (err) {
      logger.warn({ err }, 'Translation glossary could not be reloaded');
    }
  }

  private check(): Promise<void> {
    if (this.checking) return this.checking;
    this.checkedAt = this.clock.now().getTime();
    this.checking = this.compare()
      .catch((err: unknown) => logger.warn({ err }, 'Translation glossary could not be checked'))
      .finally(() => {
        this.checking = null;
      });
    return this.checking;
  }

  private async compare(): Promise<void> {
    if (this.fingerprint !== null && (await this.repository.fingerprint()) === this.fingerprint) return;
    await this.load();
  }

  private async load(): Promise<void> {
    this.generation += 1;
    const generation = this.generation;
    this.install(generation, await this.repository.snapshot());
  }

  private install(generation: number, snapshot: GlossarySnapshot): void {
    if (generation < this.installed) return;
    this.installed = generation;
    if (snapshot.fingerprint === this.fingerprint) return;
    this.glossary = mergedGlossary(snapshot.entries);
    this.fingerprint = snapshot.fingerprint;
  }
}
