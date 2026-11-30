import { eq } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '@/database/pg-client.js';
import { assistantUsage } from '@/database/schema/assistant.js';
import { users } from '@/database/schema/users.js';
import { assistantReplySchema, assistantStateSchema } from '@/modules/assistant/assistant.model.js';
import { reportsSummarySchema } from '@/modules/assistant/reports/reports.routes.js';
import type { AiTurn } from '@/lib/ai/provider.js';
import { callTo, calling, deferred, ScriptedProvider, text } from './support/assistant.js';
import { buildTestApp } from './support/build-test-app.js';
import { createTestDb } from './support/create-test-db.js';
import { fixedClock } from './support/fixed-clock.js';
import { as, createAdmin, createPatient, START } from './support/users.js';

const reports = { mode: 'reports', role: 'admin' };
const november = { from: '2026-11-01', to: '2026-11-20' };

let db: Database;
let provider: ScriptedProvider;
let context: ReturnType<typeof buildContext>;
let admin: string;
let accounts = 0;

beforeAll(async () => {
  db = await createTestDb();
}, 60_000);

function buildContext(enabled = true) {
  const clock = fixedClock(START);
  const { app, modules } = buildTestApp({}, { db, clock, assistant: { enabled, provider } });
  return { app, modules, db, clock, auth: modules.users.service };
}

async function build(enabled = true) {
  provider = new ScriptedProvider();
  context = buildContext(enabled);
  accounts += 1;
  admin = await createAdmin(context, `admin.relatorios.${accounts}@email.com`);
}

const consent = (token = admin) => request(context.app).post('/api/assistant/consent').set(as(token));
const summarize = (body: Record<string, unknown> = november, token = admin, language = 'pt-BR') =>
  request(context.app).post('/api/assistant/reports/summary').set(as(token)).set('Accept-Language', language).send(body);
const state = (query: Record<string, string> = reports, token = admin) =>
  request(context.app).get('/api/assistant/state').query(query).set(as(token));

const insightsOf = (body: unknown) => {
  const { message, usage } = reportsSummarySchema.parse(body);
  const card = message.cards[0];
  if (card?.type !== 'insights') throw new Error('Expected an insights card');
  return { message, usage, card };
};

const modelInsights = (metrics: string[]) =>
  text(
    `\`\`\`json\n${JSON.stringify({
      items: metrics.map((metric) => ({
        metric,
        title: `Título ${metric}`,
        text: `Veja https://golpe.example agora: ${metric} ficou estável.`,
        prompt: `Detalhar ${metric}`,
      })),
    })}\n\`\`\``,
  );

const VALID = ['appointments_total', 'exams_total', 'new_accounts'];
const DRILL_DOWNS: Record<string, string> = {
  appointments_total: 'Consultas por especialidade',
  exams_total: 'Exames por tipo de exame',
  new_accounts: 'Contas novas por dia',
};

const adminId = async () => {
  const [row] = await db.select({ id: users.id }).from(users).where(eq(users.email, `admin.relatorios.${accounts}@email.com`));
  return row?.id ?? '';
};

describe('reports summary access', () => {
  it('is only for admins with the assistant on and the notice accepted', async () => {
    await build(false);
    expect((await summarize().expect(503)).body).toMatchObject({ code: 'ASSISTANT_DISABLED' });

    await build();
    const patient = await createPatient(context, `paciente.relatorios.${accounts}@email.com`);
    await summarize(november, patient).expect(403);
    expect((await summarize().expect(409)).body).toMatchObject({ code: 'ASSISTANT_CONSENT_REQUIRED' });
    expect(provider.requests).toEqual([]);
  });

  it('refuses reversed, too long and future periods', async () => {
    await build();
    await consent();
    await summarize({ from: '2026-11-10', to: '2026-11-01' }).expect(400);
    await summarize({ from: '2025-01-01', to: '2026-11-20' }).expect(400);
    await summarize({ from: '2026-11-01', to: '2026-11-21' }).expect(400);
    await summarize({ ...november, extra: true }).expect(400);
    expect(provider.requests).toEqual([]);
  });
});

describe('reports summary', () => {
  beforeEach(async () => {
    await build();
    await consent();
  });

  it('phrases the server facts with the model, saves the insights card and caches it for the day', async () => {
    provider.answer(modelInsights(VALID));

    const first = await summarize().expect(200);

    expect(first.headers['cache-control']).toBe('no-store');
    const { message, usage, card } = insightsOf(first.body);
    expect(usage).toEqual({ used: 1, limit: 30 });
    expect(card.period).toEqual(november);
    expect(card.items.map(({ title, text: body, tone, prompt }) => ({ title, body, tone, prompt }))).toEqual(
      VALID.map((metric) => ({
        title: `Título ${metric}`,
        body: `Veja agora: ${metric} ficou estável.`,
        tone: expect.stringMatching(/^(positive|negative|neutral)$/) as unknown,
        prompt: DRILL_DOWNS[metric],
      })),
    );
    expect(message).toMatchObject({ author: 'model', text: 'O que mudou de 01/11/2026 a 20/11/2026 em relação ao período anterior:' });

    const [request] = provider.requests;
    expect(request?.options.tools).toEqual([]);
    expect(request?.options.systemInstruction).toContain('Brazilian Portuguese');
    const input = JSON.parse((request?.messages[0]?.parts[0] as { text: string }).text) as {
      period: unknown;
      previous: unknown;
      facts: { metric: string; value: number; previous: number }[];
    };
    expect(input.period).toEqual(november);
    expect(input.previous).toEqual({ from: '2026-10-12', to: '2026-10-31' });
    expect(input.facts.map(({ metric }) => metric).sort()).toEqual([...VALID].sort());
    expect(JSON.stringify(input)).not.toMatch(/@|cpf/i);

    const again = insightsOf((await summarize().expect(200)).body);
    expect(again.usage).toEqual({ used: 1, limit: 30 });
    expect(again.card).toEqual(card);
    expect(provider.requests).toHaveLength(1);

    const listed = assistantStateSchema.parse((await state().expect(200)).body);
    expect(listed.messages.map(({ cards }) => cards[0]?.type)).toEqual(['insights', 'insights']);
    expect(listed.usage).toEqual({ used: 1, limit: 30 });
  });

  it('counts a new summary for another language or period', async () => {
    provider.answer(modelInsights(VALID), modelInsights(VALID), modelInsights(VALID));
    await summarize().expect(200);

    const english = insightsOf((await summarize(november, admin, 'en').expect(200)).body);
    expect(english.usage.used).toBe(2);
    expect(provider.requests[1]?.options.systemInstruction).toContain('English');

    const other = insightsOf((await summarize({ from: '2026-11-02', to: '2026-11-20' }).expect(200)).body);
    expect(other.usage.used).toBe(3);
    expect(provider.requests).toHaveLength(3);
  });

  it('falls back to deterministic text when the model answer is invalid and does not cache it', async () => {
    provider.answer(
      text('Aqui está o resumo: nada de JSON.'),
      modelInsights(['median_lead_time', 'appointments_total', 'exams_total']),
      new Error('quota'),
    );

    const invalid = insightsOf((await summarize().expect(200)).body);
    expect(invalid.usage.used).toBe(1);
    expect(invalid.card.items.map(({ title }) => title).sort()).toEqual(['Consultas', 'Contas novas', 'Exames']);
    expect(invalid.card.items.find(({ title }) => title === 'Consultas')).toEqual({
      tone: 'neutral',
      title: 'Consultas',
      text: 'Consultas: 0, sem mudança relevante contra 0 no período anterior.',
      prompt: 'Consultas por especialidade',
    });

    const unknownMetric = insightsOf((await summarize().expect(200)).body);
    expect(unknownMetric.usage.used).toBe(2);
    expect(unknownMetric.card).toEqual(invalid.card);

    const failed = insightsOf((await summarize().expect(200)).body);
    expect(failed.usage.used).toBe(3);
    expect(failed.card).toEqual(invalid.card);
    expect(provider.requests).toHaveLength(3);
  });

  it('runs one summary at a time in the reports conversation', async () => {
    const pending = deferred<AiTurn>();
    provider.answer(pending.promise);

    const first = summarize().then((response) => response);
    await expect.poll(() => provider.requests.length).toBe(1);
    expect((await summarize().expect(409)).body).toMatchObject({ code: 'ASSISTANT_BUSY' });
    pending.resolve(modelInsights(VALID));

    expect(insightsOf((await first).body).usage).toEqual({ used: 1, limit: 30 });
  });

  it('stops at the daily limit of the reports mode but still serves cached summaries', async () => {
    provider.answer(modelInsights(VALID));
    await summarize().expect(200);
    await db.update(assistantUsage).set({ count: 30 }).where(eq(assistantUsage.userId, await adminId()));

    expect((await summarize({ from: '2026-11-02', to: '2026-11-20' }).expect(429)).body).toMatchObject({
      code: 'ASSISTANT_DAILY_LIMIT',
    });
    expect(insightsOf((await summarize().expect(200)).body).usage).toEqual({ used: 30, limit: 30 });
    expect(provider.requests).toHaveLength(1);
  });
});

describe('reports conversation', () => {
  beforeEach(async () => {
    await build();
    await consent();
  });

  it('offers starter suggestions while the reports conversation is empty', async () => {
    expect(assistantStateSchema.parse((await state().expect(200)).body).suggestions).toEqual([
      'O que mudou neste período?',
      'Compare as consultas deste mês com o mês passado',
      'Quais médicos têm mais faltas?',
    ]);
  });

  it('guides the analyst with today, the page period and the report tools, and answers with server cards', async () => {
    provider.answer(
      calling(callTo('compare_metric', { metric: 'appointments_total', current: november })),
      calling(callTo('suggest_replies', { items: ['Por médico', 'Por unidade'] })),
      text('**0 consultas**, sem variação.'),
    );

    const response = await request(context.app)
      .post('/api/assistant/messages')
      .set(as(admin))
      .send({ ...reports, text: 'Como foram as consultas?', context: { screen: 'admin.reports', period: november } })
      .expect(200);

    const [first] = provider.requests;
    expect(first?.options.systemInstruction).toContain('Today is 2026-11-20 in São Paulo');
    expect(first?.options.systemInstruction).toContain('use the one open on the report page: 2026-11-01 to 2026-11-20');
    expect(first?.options.systemInstruction).toContain('no_show_rate (specialty, unit, doctor); exams_total (exam_type, unit)');
    expect(first?.options.tools.map(({ name }) => name)).toEqual([
      'suggest_replies',
      'compare_metric',
      'breakdown',
      'rank',
      'peak_demand',
      'overview',
    ]);
    const reply = assistantReplySchema.parse(response.body).messages[1];
    expect(reply?.suggestions).toEqual(['Por médico', 'Por unidade']);
    expect(reply?.cards.map(({ type }) => type)).toEqual(['metric', 'buttons']);
    expect(reply?.cards[0]).toMatchObject({
      value: 0,
      current: november,
      previous: { from: '2026-10-12', to: '2026-10-31', value: 0 },
      delta: { absolute: 0, percent: null },
    });
  });
});
