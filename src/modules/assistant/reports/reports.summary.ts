import { z } from 'zod';
import { logger } from '../../../config/logger.js';
import type { AiProvider } from '../../../lib/ai/provider.js';
import { invalidData } from '../../../lib/app-error.js';
import type { Clock } from '../../../lib/clock.js';
import { currentLocale } from '../../../lib/locale-context.js';
import type { Locale } from '../../../lib/locale.js';
import { translate } from '../../../lib/messages.js';
import type { AssistantCard, insightTones } from '../assistant.cards.js';
import { stripUrls } from '../assistant.history.js';
import {
  ASSISTANT_CONSENT_VERSION,
  ASSISTANT_DAILY_LIMITS,
  type AssistantMessageView,
  type AssistantUsageView,
} from '../assistant.model.js';
import { LANGUAGE } from '../assistant.prompt.js';
import type { AssistantRepository, NewMessage } from '../assistant.repository.js';
import { assistantError, type AssistantService } from '../assistant.service.js';
import { drillDowns, fill, formatValue, metricLabel, periodText } from './reports.cards.js';
import type { ReportsSource } from './reports.data.js';
import { summaryErrors, summaryFallback, summaryLead } from './reports.messages.js';
import {
  deltaOf,
  metricKeys,
  metricOf,
  partsFor,
  type Delta,
  type MetricKey,
  type ReportsData,
  type ValueFormat,
} from './reports.metrics.js';
import { precedingPeriod, todayIn, type Period } from './reports.periods.js';

export const SUMMARY_METRICS = [
  'appointments_total',
  'exams_total',
  'cancellation_rate',
  'no_show_rate',
  'new_accounts',
  'average_rating',
  'grid_occupancy',
  'median_lead_time',
  'reschedules',
] as const satisfies readonly MetricKey[];

const SUMMARY_PARTS = [...new Set(SUMMARY_METRICS.flatMap((metric) => partsFor(metric)))];

export const MIN_INSIGHTS = 3;
export const MAX_INSIGHTS = 5;
export const NOTABLE_SCORE = 5;
export const SUMMARY_CACHE_SIZE = 200;

const REPORTS_AREA = { mode: 'reports', role: 'admin' } as const;

type InsightTone = (typeof insightTones)[number];
type InsightsCard = Extract<AssistantCard, { type: 'insights' }>;
type Insight = InsightsCard['items'][number];
interface SummaryReply {
  message: AssistantMessageView;
  usage: AssistantUsageView;
}

export interface Fact {
  metric: MetricKey;
  format: ValueFormat;
  value: number;
  previous: number;
  delta: Delta;
  score: number;
  tone: InsightTone;
}

export function scoreOf(format: ValueFormat, { absolute, percent }: Delta): number {
  if (format === 'percent') return Math.abs(absolute) * 2;
  if (format === 'rating') return Math.abs(absolute) * 50;
  if (percent === null) return absolute === 0 ? 0 : 100;
  return Math.abs(percent);
}

export function topMovers(current: ReportsData, previous: ReportsData): Fact[] {
  const facts = SUMMARY_METRICS.flatMap((metric): Fact[] => {
    const { format, better, value: read } = metricOf(metric);
    const value = read(current);
    const prior = read(previous);
    if (value === null || prior === null) return [];
    const delta = deltaOf(value, prior);
    const score = scoreOf(format, delta);
    const improved = (delta.absolute > 0) === (better === 'up');
    const tone: InsightTone = score < NOTABLE_SCORE ? 'neutral' : improved ? 'positive' : 'negative';
    return [{ metric, format, value, previous: prior, delta, score, tone }];
  });
  const ranked = facts.sort((a, b) => b.score - a.score);
  const notable = ranked.filter((fact) => fact.score >= NOTABLE_SCORE).slice(0, MAX_INSIGHTS);
  return notable.length >= MIN_INSIGHTS ? notable : ranked.slice(0, MIN_INSIGHTS);
}

function changeText({ format, delta }: Fact, locale: Locale): string {
  const sign = delta.absolute > 0 ? '+' : '';
  if (format === 'percent') return `${sign}${formatValue(delta.absolute, 'rating', locale)} p.p.`;
  if (format === 'rating' || delta.percent === null) return `${sign}${formatValue(delta.absolute, format, locale)}`;
  return `${sign}${formatValue(delta.percent, 'percent', locale)}`;
}

const drillDownOf = (metric: MetricKey, locale: Locale) => drillDowns(metric, locale)[0] ?? metricLabel(metric, locale);

export function fallbackInsights(facts: readonly Fact[], locale: Locale): Insight[] {
  return facts.map((fact) => {
    const label = metricLabel(fact.metric, locale);
    const values = {
      label,
      value: formatValue(fact.value, fact.format, locale),
      previous: formatValue(fact.previous, fact.format, locale),
      change: changeText(fact, locale),
    };
    return {
      tone: fact.tone,
      title: label,
      text: fill(translate(fact.tone === 'neutral' ? summaryFallback.steady : summaryFallback.text, locale), values),
      prompt: drillDownOf(fact.metric, locale),
    };
  });
}

const modelInsights = z.object({
  items: z
    .array(
      z.object({
        metric: z.enum(metricKeys),
        title: z.string().trim().min(1).max(80),
        text: z.string().trim().min(1).max(300),
      }),
    )
    .min(1)
    .max(MAX_INSIGHTS),
});

function jsonOf(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

export function parseInsights(text: string, facts: readonly Fact[], locale: Locale): Insight[] | null {
  const parsed = modelInsights.safeParse(jsonOf(text));
  if (!parsed.success) return null;
  const byMetric = new Map(facts.map((fact) => [fact.metric, fact]));
  const metrics = parsed.data.items.map(({ metric }) => metric);
  if (new Set(metrics).size !== metrics.length || metrics.some((metric) => !byMetric.has(metric))) return null;
  if (parsed.data.items.length < Math.min(MIN_INSIGHTS, facts.length)) return null;
  return parsed.data.items.map(({ metric, title, text: body }) => ({
    tone: byMetric.get(metric)?.tone ?? 'neutral',
    title: stripUrls(title),
    text: stripUrls(body),
    prompt: drillDownOf(metric, locale),
  }));
}

function summaryInstruction(locale: Locale, facts: number): string {
  return [
    'You write the "What changed" summary of the Saúde+ clinic reports for an administrator.',
    'The user message is JSON computed by the server: the period, the comparison period and facts with each metric value, its previous value, its change and its tone (positive, negative or neutral).',
    `Write ${Math.min(MIN_INSIGHTS, facts)} to ${Math.min(MAX_INSIGHTS, facts)} insights, one per fact, starting with the most relevant.`,
    'Reply only with JSON in this shape: {"items":[{"metric":"<metric key from the facts>","title":"<up to 60 characters>","text":"<one or two sentences, up to 200 characters>"}]}.',
    'Use only the numbers in the facts, exactly as given. Never invent numbers, never write URLs and never mention patients.',
    `Write in ${LANGUAGE[locale]}.`,
  ].join('\n');
}

function insightsMessage(card: InsightsCard, locale: Locale): NewMessage {
  const summary = card.items.map(({ title, text }) => `${title}: ${text}`).join('\n');
  const lead = fill(translate(summaryLead, locale), { period: periodText(card.period, locale) });
  return { author: 'model', parts: [{ text: summary }], text: lead, hidden: false, cards: [card] };
}

export class SummaryCache {
  private readonly entries = new Map<string, { day: string; card: InsightsCard }>();

  get(key: string): InsightsCard | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.card;
  }

  set(key: string, day: string, card: InsightsCard): void {
    this.entries.delete(key);
    for (const [stored, entry] of this.entries) if (entry.day !== day) this.entries.delete(stored);
    const oldest = this.entries.keys().next();
    if (this.entries.size >= SUMMARY_CACHE_SIZE && !oldest.done) this.entries.delete(oldest.value);
    this.entries.set(key, { day, card });
  }
}

export class ReportsSummaryService {
  private readonly cache = new SummaryCache();

  constructor(
    private readonly assistant: AssistantService,
    private readonly repository: AssistantRepository,
    private readonly clock: Clock,
    private readonly source: ReportsSource,
    private readonly provider: AiProvider | null,
  ) {}

  async summarize(userId: string, period: Period): Promise<SummaryReply> {
    if (!this.provider) throw assistantError('disabled');
    const provider = this.provider;
    const now = this.clock.now();
    const today = todayIn(now);
    if (period.to > today) throw invalidData({ to: summaryErrors.futurePeriod });
    if (!(await this.repository.hasConsent(userId, ASSISTANT_CONSENT_VERSION))) throw assistantError('consentRequired');
    const locale = currentLocale();
    const key = [period.from, period.to, locale, today].join('|');
    return this.assistant.withConversation(userId, REPORTS_AREA, now, async (conversationId) => {
      const cached = this.cache.get(key);
      if (cached) {
        const used = await this.repository.usedOn(userId, today, REPORTS_AREA.mode);
        return this.save(conversationId, cached, now, { used, limit: ASSISTANT_DAILY_LIMITS.reports });
      }
      return this.assistant.withUsage(userId, REPORTS_AREA.mode, now, async (usage, spend) => {
        const card = await this.compose(provider, period, now, locale, key, today);
        spend();
        return this.save(conversationId, card, now, usage);
      });
    });
  }

  private async save(conversationId: string, card: InsightsCard, now: Date, usage: AssistantUsageView): Promise<SummaryReply> {
    const saved = await this.repository.saveTurn(conversationId, [], () => [insightsMessage(card, currentLocale())], now);
    const [message] = saved ? await this.assistant.toViews(saved, now) : [];
    if (!message) throw assistantError('conversationReset');
    return { message, usage };
  }

  private async compose(
    provider: AiProvider,
    period: Period,
    now: Date,
    locale: Locale,
    key: string,
    today: string,
  ): Promise<InsightsCard> {
    const previous = precedingPeriod(period);
    const [current, before] = await Promise.all([
      this.source.load(period, now, locale, SUMMARY_PARTS),
      this.source.load(previous, now, locale, SUMMARY_PARTS),
    ]);
    const facts = topMovers(current, before);
    const items = await this.phrase(provider, { period, previous, facts }, locale);
    if (items) {
      const card: InsightsCard = { type: 'insights', period, items };
      this.cache.set(key, today, card);
      return card;
    }
    return { type: 'insights', period, items: fallbackInsights(facts, locale) };
  }

  private async phrase(
    provider: AiProvider,
    { period, previous, facts }: { period: Period; previous: Period; facts: Fact[] },
    locale: Locale,
  ): Promise<Insight[] | null> {
    if (facts.length === 0) return null;
    const input = {
      period,
      previous,
      facts: facts.map(({ metric, format, value, previous: prior, delta, tone }) => ({
        metric,
        label: metricLabel(metric, locale),
        format,
        value,
        previous: prior,
        change: delta,
        tone,
      })),
    };
    try {
      const turn = await provider.generate([{ role: 'user', parts: [{ text: JSON.stringify(input) }] }], {
        systemInstruction: summaryInstruction(locale, facts.length),
        tools: [],
      });
      const items = parseInsights(turn.text, facts, locale);
      if (!items) logger.warn('Reports summary model answer was invalid; using the fallback text');
      return items;
    } catch (error) {
      logger.warn({ err: error }, 'Reports summary model failed; using the fallback text');
      return null;
    }
  }
}
