import { inArray, sql } from 'drizzle-orm';
import type pg from 'pg';
import { logger } from '../../config/logger.js';
import type { Database } from '../../database/pg-client.js';
import type { TranslatableEntity } from '../../database/schema/content-translations.js';
import { runWithSessionLock } from '../../database/session-lock.js';
import { isLocale, locales, type Locale } from '../../lib/locale.js';
import { QueueFullError, Semaphore } from '../../lib/semaphore.js';
import type { Glossary, GlossarySource, TranslationService } from '../../translation/index.js';
import {
  isCurrent,
  saveMachineTranslation,
  storedKey,
  storedTexts,
  translatableSources,
} from './content-translations.machine.js';

const PREFILL_LOCK = 727_008;
const MAX_WAITING = 100;
const CATCH_UP_MS = 30_000;

interface SourceRow {
  id: string;
  sourceLocale: Locale;
  texts: Record<string, string | null>;
}

interface Field {
  entity: TranslatableEntity;
  row: SourceRow;
  field: string;
  text: string;
  locale: Locale;
  glossary: Glossary;
}

export interface PrefillOptions {
  maxWaiting?: number;
  catchUpMs?: number;
}

export type PrefillReport = Record<TranslatableEntity, number>;
export type Prefill = Pick<MachinePrefill, 'after'>;

export class MachinePrefill {
  private readonly queue: Semaphore;
  private readonly catchUpMs: number;
  private readonly running = new Set<Promise<void>>();
  private catchingUp = false;
  private stopped = false;

  constructor(
    private readonly db: Database,
    private readonly translation: TranslationService,
    private readonly glossary: GlossarySource,
    options: PrefillOptions = {},
  ) {
    this.queue = new Semaphore(1, options.maxWaiting ?? MAX_WAITING);
    this.catchUpMs = options.catchUpMs ?? CATCH_UP_MS;
  }

  schedule(entity: TranslatableEntity, id: string): void {
    if (this.stopped || !this.translation.enabled) return;
    this.track(
      this.queue.run(() => this.fill(entity, [id])).catch((err: unknown) => {
        if (!(err instanceof QueueFullError)) throw err;
        this.catchUp();
      }),
      { entity, id },
    );
  }

  async after<T extends { id: string } | undefined>(entity: TranslatableEntity, write: Promise<T>): Promise<T> {
    const saved = await write;
    if (saved) this.schedule(entity, saved.id);
    return saved;
  }

  start(pool: pg.Pool): void {
    if (!this.stopped && this.translation.enabled) this.track(this.runExclusive(pool), {});
  }

  stop(): void {
    this.stopped = true;
  }

  async settled(): Promise<void> {
    while (this.running.size > 0) await Promise.allSettled([...this.running]);
  }

  async run(): Promise<PrefillReport> {
    return {
      specialty: await this.fill('specialty'),
      unit: await this.fill('unit'),
      exam_type: await this.fill('exam_type'),
      announcement: await this.fill('announcement'),
    };
  }

  runExclusive(pool: pg.Pool): Promise<PrefillReport | undefined> {
    return runWithSessionLock(pool, PREFILL_LOCK, 'Machine translation prefill', () => this.run());
  }

  async fill(entity: TranslatableEntity, ids?: readonly string[]): Promise<number> {
    const rows = await this.sources(entity, ids);
    if (rows.length === 0) return 0;
    const glossary = await this.glossary.current();
    let written = 0;
    for (const locale of locales) {
      const pending = rows.filter((row) => row.sourceLocale !== locale);
      const stored = await storedTexts(
        this.db,
        pending.map((row) => ({ entity, id: row.id })),
        locale,
      );
      const byKey = new Map(stored.map((row) => [storedKey(row.entityType, row.entityId, row.field), row]));
      for (const row of pending) {
        for (const [field, text] of Object.entries(row.texts)) {
          if (this.stopped) return written;
          if (!text?.trim() || isCurrent(byKey.get(storedKey(entity, row.id, field)), text, glossary)) continue;
          if (await this.translateField({ entity, row, field, text, locale, glossary })) written += 1;
        }
      }
    }
    return written;
  }

  private track(work: Promise<unknown>, context: object): void {
    const task: Promise<void> = work
      .then(
        () => undefined,
        (err: unknown) => logger.warn({ err, ...context }, 'Machine translation prefill failed'),
      )
      .finally(() => this.running.delete(task));
    this.running.add(task);
  }

  private catchUp(): void {
    if (this.catchingUp) return;
    this.catchingUp = true;
    const delay = new Promise<void>((resolve) => setTimeout(resolve, this.catchUpMs).unref());
    this.track(
      delay
        .then(() => {
          this.catchingUp = false;
          return this.stopped ? undefined : this.run();
        })
        .finally(() => {
          this.catchingUp = false;
        }),
      {},
    );
  }

  private sources(entity: TranslatableEntity, ids: readonly string[] | undefined): Promise<SourceRow[]> {
    const { table, id, sourceLocale, columns } = translatableSources[entity];
    const pairs = Object.entries(columns).map(([field, column]) => sql`${field}::text, ${column}`);
    return this.db
      .select({
        id: sql<string>`${id}`,
        sourceLocale: sql<Locale>`${sourceLocale}`,
        texts: sql<Record<string, string | null>>`jsonb_build_object(${sql.join(pairs, sql`, `)})`,
      })
      .from(table)
      .where(ids ? inArray(id, [...ids]) : undefined);
  }

  private async translateField({ entity, row, field, text, locale, glossary }: Field): Promise<boolean> {
    try {
      const outcome = await this.translation.translate(text, {
        target: locale,
        authorLocale: row.sourceLocale,
        glossary,
        titleCase: true,
      });
      const untranslatable = outcome.source === null || outcome.source === locale;
      if (!outcome.translated && !untranslatable) return false;
      const saved = await saveMachineTranslation(this.db, {
        entity,
        id: row.id,
        field,
        locale,
        source: text,
        sourceLocale: outcome.translated && isLocale(outcome.source) ? outcome.source : row.sourceLocale,
        text: outcome.translated ? outcome.text : text,
        glossaryHash: glossary.digestFor(text),
      });
      return saved && outcome.translated;
    } catch (err) {
      logger.warn({ err, entity, id: row.id, field, locale }, 'Machine translation of a field failed');
      return false;
    }
  }
}
