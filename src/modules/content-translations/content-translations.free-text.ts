import { logger } from '../../config/logger.js';
import type { Database } from '../../database/pg-client.js';
import type { Clock } from '../../lib/clock.js';
import { currentLocale } from '../../lib/locale-context.js';
import { DEFAULT_LOCALE, isLocale, locales, type Locale } from '../../lib/locale.js';
import { TtlCache } from '../../lib/ttl-cache.js';
import {
  builtInGlossarySource,
  detectLanguage,
  isTranslatable,
  type Glossary,
  type GlossarySource,
  type TranslationOutcome,
  type TranslationService,
} from '../../translation/index.js';
import {
  isCurrent,
  sameSource,
  saveMachineTranslation,
  storedKey,
  storedTexts,
  type FreeTextEntity,
} from './content-translations.machine.js';
import { contentHash } from './content-translations.texts.js';

export interface FreeText {
  entity: FreeTextEntity;
  id: string;
  field: string;
  text: string | null;
  sourceLocale: Locale | null;
  authorLocale?: Locale | null | undefined;
  protectedTerms?: readonly (string | null | undefined)[] | undefined;
  titleCase?: boolean | undefined;
}

export interface FreeTextOptions {
  deadlineMs?: number;
  maxPerRequest?: number;
  glossary?: GlossarySource;
}

interface Pending extends FreeText {
  text: string;
  terms: string[];
}

const DEADLINE_MS = 2500;
const MAX_PER_REQUEST = 25;
const SAME_LANGUAGE_TTL = 60 * 60_000;
const UNAVAILABLE_TTL = 30_000;
const NEGATIVE_ENTRIES = 5000;
const DETECTION_TTL = 60 * 60_000;
const DETECTION_ENTRIES = 5000;

export async function detectSourceLocale(
  text: string | null | undefined,
  authorLocale: Locale = currentLocale(),
): Promise<Locale | null> {
  if (!text?.trim()) return null;
  const detected = await detectLanguage(text, { authorLocale, candidates: locales });
  return detected && isLocale(detected.language) ? detected.language : authorLocale;
}

export async function sourceLocaleOf(text: string | null | undefined): Promise<Locale> {
  return (await detectSourceLocale(text)) ?? currentLocale();
}

const caseMode = ({ titleCase }: Pending) => (titleCase ? 'title' : 'plain');

function requestKey(item: Pending, locale: Locale, glossary: Glossary): string {
  const { text, sourceLocale, terms } = item;
  return [contentHash(text), sourceLocale ?? '', locale, glossary.version, caseMode(item), ...[...terms].sort()].join(
    '\u0000',
  );
}

function pendingOf(item: FreeText, locale: Locale): Pending | null {
  const { text, sourceLocale } = item;
  if (text === null || sourceLocale === locale) return null;
  const terms = [...new Set((item.protectedTerms ?? []).filter((term): term is string => Boolean(term?.trim())))];
  return isTranslatable(text, terms, item.titleCase) ? { ...item, text, terms } : null;
}

function detectionKey(item: Pending, author: Locale): string {
  return [contentHash(item.text), author, caseMode(item), ...[...item.terms].sort()].join('\u0000');
}

export class FreeTextBatch {
  private readonly items: FreeText[] = [];
  private results: readonly (string | null)[] = [];

  add(item: FreeText): () => string | null {
    if (item.text === null) return () => null;
    const index = this.items.push(item) - 1;
    return () => this.results[index] ?? item.text;
  }

  async translate(freeText: Pick<FreeTextTranslator, 'translate'>, locale?: Locale): Promise<void> {
    this.results = await freeText.translate(this.items, locale);
  }
}

export class FreeTextTranslator {
  private readonly inFlight = new Map<string, Promise<TranslationOutcome>>();
  private readonly sameLanguage: TtlCache<true>;
  private readonly unavailable: TtlCache<true>;
  private readonly detected: TtlCache<string>;
  private readonly writes = new Set<Promise<void>>();
  private readonly deadlineMs: number;
  private readonly maxPerRequest: number;
  private readonly glossary: GlossarySource;

  constructor(
    private readonly db: Database,
    private readonly translation: TranslationService,
    clock: Clock,
    options: FreeTextOptions = {},
  ) {
    this.sameLanguage = new TtlCache(clock, SAME_LANGUAGE_TTL, NEGATIVE_ENTRIES);
    this.unavailable = new TtlCache(clock, UNAVAILABLE_TTL, NEGATIVE_ENTRIES);
    this.detected = new TtlCache(clock, DETECTION_TTL, DETECTION_ENTRIES);
    this.deadlineMs = options.deadlineMs ?? DEADLINE_MS;
    this.maxPerRequest = options.maxPerRequest ?? MAX_PER_REQUEST;
    this.glossary = options.glossary ?? builtInGlossarySource;
  }

  async translate(texts: readonly FreeText[], locale: Locale = currentLocale()): Promise<(string | null)[]> {
    const pending = await Promise.all(texts.map((item) => this.withSource(pendingOf(item, locale), locale)));
    const wanted = pending.filter((item): item is Pending => item !== null);
    if (wanted.length === 0) return texts.map((item) => item.text);
    try {
      const found = await this.lookup(wanted, locale, await this.glossary.current());
      return pending.map((item, index) => (item ? (found.get(item) ?? item.text) : (texts[index]?.text ?? null)));
    } catch (err) {
      logger.warn({ err }, 'Free text translation failed');
      return texts.map((item) => item.text);
    }
  }

  async settled(): Promise<void> {
    while (this.writes.size > 0) await Promise.allSettled([...this.writes]);
  }

  private async withSource(item: Pending | null, locale: Locale): Promise<Pending | null> {
    if (!item || item.sourceLocale) return item;
    const author = item.authorLocale ?? DEFAULT_LOCALE;
    const language = await this.detected.resolve(detectionKey(item, author), async () => {
      const found = await detectLanguage(item.text, {
        protectedTerms: item.terms,
        tieBreaker: author,
        titleCase: item.titleCase,
      });
      return found ? found.language : author;
    });
    if (language === locale) return null;
    return isLocale(language) ? { ...item, sourceLocale: language } : item;
  }

  private async lookup(items: Pending[], locale: Locale, glossary: Glossary): Promise<Map<Pending, string>> {
    const rows = await storedTexts(this.db, items, locale);
    const stored = new Map(rows.map((row) => [storedKey(row.entityType, row.entityId, row.field), row]));
    const found = new Map<Pending, string>();
    const groups = new Map<string, Pending[]>();
    for (const item of items) {
      const row = stored.get(storedKey(item.entity, item.id, item.field));
      if (sameSource(row, item.text)) found.set(item, row.text);
      if (isCurrent(row, item.text, glossary)) continue;
      const key = requestKey(item, locale, glossary);
      if (this.sameLanguage.has(key) || this.unavailable.has(key)) continue;
      groups.set(key, [...(groups.get(key) ?? []), item]);
    }
    const started = [...groups].slice(0, this.maxPerRequest);
    if (started.length === 0) return found;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = Symbol('late');
    const deadline = new Promise<typeof late>((resolve) => {
      timer = setTimeout(() => resolve(late), this.deadlineMs);
      timer.unref?.();
    });
    try {
      const results = await Promise.all(
        started.map(([key, group]) => Promise.race([this.translateGroup(key, group, locale, glossary), deadline])),
      );
      started.forEach(([key, group], index) => {
        const text = results[index];
        if (text === late) this.unavailable.set(key, true);
        else if (text) for (const item of group) found.set(item, text);
      });
    } finally {
      clearTimeout(timer);
    }
    return found;
  }

  private async translateGroup(key: string, group: Pending[], locale: Locale, glossary: Glossary): Promise<string | null> {
    const [first] = group;
    if (!first) return null;
    try {
      const outcome = await this.shared(key, first, locale, glossary);
      if (!outcome.translated) {
        const settled = outcome.source === null || outcome.source === locale;
        (settled ? this.sameLanguage : this.unavailable).set(key, true);
        return null;
      }
      this.track(this.store(group, outcome, locale, glossary));
      return outcome.text;
    } catch (err) {
      logger.warn({ err }, 'Free text translation failed');
      this.unavailable.set(key, true);
      return null;
    }
  }

  private shared(key: string, item: Pending, locale: Locale, glossary: Glossary): Promise<TranslationOutcome> {
    const running = this.inFlight.get(key);
    if (running) return running;
    const work = this.translation
      .translate(item.text, {
        target: locale,
        authorLocale: item.sourceLocale ?? undefined,
        protectedTerms: item.terms,
        glossary,
        titleCase: item.titleCase,
      })
      .finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, work);
    return work;
  }

  private async store(group: Pending[], outcome: TranslationOutcome, locale: Locale, glossary: Glossary): Promise<void> {
    for (const item of group) {
      const sourceLocale = item.sourceLocale ?? (isLocale(outcome.source) ? outcome.source : null);
      if (!sourceLocale || sourceLocale === locale) continue;
      await saveMachineTranslation(this.db, {
        entity: item.entity,
        id: item.id,
        field: item.field,
        locale,
        source: item.text,
        sourceLocale,
        text: outcome.text,
        glossaryHash: glossary.digestFor(item.text),
      });
    }
  }

  private track(write: Promise<void>): void {
    const tracked = write
      .catch((err: unknown) => logger.warn({ err }, 'Machine translation could not be cached'))
      .finally(() => this.writes.delete(tracked));
    this.writes.add(tracked);
  }
}
