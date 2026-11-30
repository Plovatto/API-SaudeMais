import { describe, expect, it } from 'vitest';
import { drillDowns } from '@/modules/assistant/reports/reports.cards.js';
import {
  fallbackInsights,
  parseInsights,
  scoreOf,
  SUMMARY_CACHE_SIZE,
  SummaryCache,
  topMovers,
} from '@/modules/assistant/reports/reports.summary.js';
import { reportsData } from './support/reports-data.js';

const current = reportsData(
  { from: '2026-11-01', to: '2026-11-07' },
  {
    appointments: { total: 60, completed: 40, cancelled: 12, noShow: 4 },
    exams: { total: 20, completed: 18, cancelled: 1 },
    signups: [3],
    ratings: [{ average: 4, ratings: 10 }],
    occupancy: 0.7,
    reschedules: 2,
  },
);
const previous = reportsData(
  { from: '2026-10-25', to: '2026-10-31' },
  {
    appointments: { total: 50, completed: 40, cancelled: 5, noShow: 4 },
    exams: { total: 20, completed: 15, cancelled: 0 },
    signups: [0],
    ratings: [{ average: 4.6, ratings: 8 }],
    occupancy: 0.69,
    reschedules: 2,
  },
);

describe('reports summary movers', () => {
  it('scores changes by format so rates and ratings compete with counts', () => {
    expect(scoreOf('count', { absolute: 10, percent: 20 })).toBe(20);
    expect(scoreOf('count', { absolute: 3, percent: null })).toBe(100);
    expect(scoreOf('percent', { absolute: -2.5, percent: -20 })).toBe(5);
    expect(scoreOf('rating', { absolute: -0.4, percent: -8.7 })).toBe(20);
  });

  it('picks the biggest movers with the tone of the better direction', () => {
    expect(topMovers(current, previous).map(({ metric, tone, value, previous: prior }) => ({ metric, tone, value, prior }))).toEqual([
      { metric: 'new_accounts', tone: 'positive', value: 3, prior: 0 },
      { metric: 'average_rating', tone: 'negative', value: 4, prior: 4.6 },
      { metric: 'appointments_total', tone: 'positive', value: 60, prior: 50 },
      { metric: 'cancellation_rate', tone: 'negative', value: 20, prior: 10 },
    ]);
  });

  it('keeps at least three facts even when nothing moved', () => {
    const facts = topMovers(previous, previous);
    expect(facts).toHaveLength(3);
    expect(facts.every(({ tone }) => tone === 'neutral')).toBe(true);
  });

  it('writes fallback insights with server numbers in the user language', () => {
    const facts = topMovers(current, previous).filter(({ metric }) => ['new_accounts', 'cancellation_rate'].includes(metric));
    expect(fallbackInsights(facts, 'en')).toEqual([
      {
        tone: 'positive',
        title: 'New accounts',
        text: 'New accounts: 3 (+3) against 0 in the previous period.',
        prompt: 'New accounts by day',
      },
      {
        tone: 'negative',
        title: 'Cancellation rate',
        text: 'Cancellation rate: 20% (+10 p.p.) against 10% in the previous period.',
        prompt: 'Cancellation rate by specialty',
      },
    ]);
  });

  it('accepts only model JSON about the given facts, once each', () => {
    const facts = topMovers(current, previous);
    const item = (metric: string) => ({ metric, title: 'T', text: 'Texto', prompt: 'P?' });
    const answer = (metrics: string[]) => JSON.stringify({ items: metrics.map(item) });

    expect(parseInsights(answer(['new_accounts', 'cancellation_rate', 'appointments_total']), facts, 'pt')).toEqual([
      { tone: 'positive', title: 'T', text: 'Texto', prompt: 'Contas novas por dia' },
      { tone: 'negative', title: 'T', text: 'Texto', prompt: 'Taxa de cancelamento por especialidade' },
      { tone: 'positive', title: 'T', text: 'Texto', prompt: 'Consultas por especialidade' },
    ]);
    expect(parseInsights(answer(['new_accounts', 'new_accounts', 'appointments_total']), facts, 'pt')).toBeNull();
    expect(parseInsights(answer(['new_accounts', 'reschedules', 'appointments_total']), facts, 'pt')).toBeNull();
    expect(parseInsights(answer(['new_accounts']), facts, 'pt')).toBeNull();
    expect(parseInsights('{"items": [', facts, 'pt')).toBeNull();
    expect(parseInsights('sem json', facts, 'pt')).toBeNull();
  });
});

describe('summary cache', () => {
  const card = (from: string) => ({ type: 'insights' as const, period: { from, to: from }, items: [] });

  it('drops the least recently read summary when full and every summary of another day', () => {
    const cache = new SummaryCache();
    const keys = Array.from({ length: SUMMARY_CACHE_SIZE }, (_, index) => `key-${index}`);
    for (const key of keys) cache.set(key, '2026-11-20', card(key));
    expect(cache.get('key-0')).toEqual(card('key-0'));

    cache.set('fresh', '2026-11-20', card('fresh'));
    expect(cache.get('key-0')).toEqual(card('key-0'));
    expect(cache.get('key-1')).toBeUndefined();
    expect(cache.get('fresh')).toEqual(card('fresh'));

    cache.set('tomorrow', '2026-11-21', card('tomorrow'));
    expect(cache.get('key-0')).toBeUndefined();
    expect(cache.get('fresh')).toBeUndefined();
    expect(cache.get('tomorrow')).toEqual(card('tomorrow'));
  });
});

describe('insight drill-downs', () => {
  it('builds every follow-up from a supported breakdown or comparison of the metric', () => {
    expect(drillDowns('no_show_rate', 'pt')).toEqual([
      'Taxa de faltas por especialidade',
      'Taxa de faltas por unidade',
      'Taxa de faltas por médico',
    ]);
    expect(drillDowns('new_accounts', 'en')).toEqual(['New accounts by day', 'New accounts by week']);
    expect(drillDowns('median_lead_time', 'pt')).toEqual(['Compare antecedência mediana com o mesmo período do ano passado']);
    expect(drillDowns('appointments_total', 'pt', 'specialty')).toEqual(['Consultas por unidade', 'Consultas por médico']);
  });
});
