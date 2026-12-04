import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '@/database/pg-client.js';
import type { AiTurn } from '@/lib/ai/provider.js';
import {
  assistantConsents,
  assistantConversations,
  assistantMessages,
  assistantPendingActions,
  assistantUsage,
} from '@/database/schema/assistant.js';
import { users } from '@/database/schema/users.js';
import { AppError } from '@/lib/app-error.js';
import {
  assistantActionResultSchema,
  assistantReplySchema,
  assistantStateSchema,
} from '@/modules/assistant/assistant.model.js';
import {
  callTo,
  calling,
  deferred,
  registerTestActions,
  ScriptedProvider,
  text,
  type TestActions,
} from './support/assistant.js';
import { buildTestApp } from './support/build-test-app.js';
import { createTestDb } from './support/create-test-db.js';
import { fixedClock } from './support/fixed-clock.js';
import { as, createAdmin, createPatient, START } from './support/users.js';

interface Card {
  type: string;
  actionId?: string;
  state?: string;
  tone?: string;
  title?: string;
  text?: string;
}

interface MessageView {
  id: string;
  author: string;
  text: string;
  cards: Card[];
  suggestions: string[];
}

interface ErrorBody {
  code: string;
  fields?: Record<string, string>;
}

const help = { mode: 'help', role: 'patient' };
const MINUTE = 60_000;

let db: Database;
let context: ReturnType<typeof buildContext>;
let provider: ScriptedProvider;
let patient: string;
let patientId: string;
let actions: TestActions;
let accounts = 0;

beforeAll(async () => {
  db = await createTestDb();
}, 60_000);

function buildContext(enabled: boolean) {
  const clock = fixedClock(START);
  const { app, modules } = buildTestApp({}, { db, clock, assistant: { enabled, provider } });
  return { app, modules, db, clock, auth: modules.users.service };
}

async function newPatient() {
  accounts += 1;
  const email = `paciente.assistente.${accounts}@email.com`;
  const token = await createPatient(context, email);
  const [row] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
  return { token, id: row?.id ?? '' };
}

async function build(enabled = true, executorRoles: ('patient' | 'doctor' | 'admin')[] = ['patient']) {
  provider = new ScriptedProvider();
  context = buildContext(enabled);
  ({ token: patient, id: patientId } = await newPatient());
  actions = registerTestActions(context.modules.assistant.tools, executorRoles);
}

const storedMessages = () =>
  db
    .select({ hidden: assistantMessages.hidden })
    .from(assistantMessages)
    .innerJoin(assistantConversations, eq(assistantConversations.id, assistantMessages.conversationId))
    .where(eq(assistantConversations.userId, patientId))
    .orderBy(assistantMessages.id);

const storedAction = async () =>
  (
    await db
      .select({ status: assistantPendingActions.status, result: assistantPendingActions.result })
      .from(assistantPendingActions)
      .where(eq(assistantPendingActions.userId, patientId))
  )[0];

const consent = (token = patient) => request(context.app).post('/api/assistant/consent').set(as(token));
const state = (token = patient, query: Record<string, string> = help) =>
  request(context.app).get('/api/assistant/state').query(query).set(as(token));
const send = (body: Record<string, unknown>, token = patient) =>
  request(context.app)
    .post('/api/assistant/messages')
    .set(as(token))
    .send({ ...help, ...body });
const resolve = (id: string, resolution: 'confirm' | 'cancel', token = patient) =>
  request(context.app).post(`/api/assistant/actions/${id}/${resolution}`).set(as(token));
const reset = (token = patient, query: Record<string, string> = help) =>
  request(context.app).delete('/api/assistant/conversation').query(query).set(as(token));

const messagesOf = (body: unknown) => assistantReplySchema.parse(body).messages as MessageView[];
const codeOf = (body: unknown) => (body as ErrorBody).code;

async function proposeTest() {
  provider.answer(calling(callTo('propose_test', { value: 'abc' })), text('Confirme abaixo.'));
  const response = await send({ text: 'Faça o teste' }).expect(200);
  const confirm = messagesOf(response.body)[1]?.cards.find((card) => card.type === 'confirm');
  return confirm?.actionId ?? '';
}

describe('assistant switched off', () => {
  beforeEach(() => build(false));

  it('reports the assistant as off and refuses to chat while still allowing a reset', async () => {
    const response = await state().expect(200);

    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toEqual({
      enabled: false,
      consentRequired: false,
      usage: { used: 0, limit: 50 },
      messages: [],
      suggestions: [],
    });
    expect(codeOf((await consent().expect(503)).body)).toBe('ASSISTANT_DISABLED');
    expect(codeOf((await send({ text: 'Oi' }).expect(503)).body)).toBe('ASSISTANT_DISABLED');
    await reset().expect(204);
    expect(provider.requests).toEqual([]);
  });
});

describe('assistant conversation', () => {
  beforeEach(() => build());

  it('asks for the first-use notice before chatting and remembers it', async () => {
    expect(assistantStateSchema.parse((await state().expect(200)).body)).toMatchObject({
      enabled: true,
      consentRequired: true,
      usage: { used: 0, limit: 50 },
    });
    expect(codeOf((await send({ text: 'Oi' }).expect(409)).body)).toBe('ASSISTANT_CONSENT_REQUIRED');

    await consent().expect(204);
    await consent().expect(204);

    expect((await state().expect(200)).body).toMatchObject({ consentRequired: false });
    expect(provider.requests).toEqual([]);
  });

  it('checks the area role and keeps the reports assistant for admins', async () => {
    const admin = await createAdmin(context, `admin.assistente.${accounts}@email.com`);

    await state(patient, { mode: 'help', role: 'admin' }).expect(403);
    const invalid = await state(patient, { mode: 'reports', role: 'patient' }).expect(400);
    expect((invalid.body as ErrorBody).fields).toHaveProperty('role');
    await state(patient, { mode: 'reports', role: 'admin' }).expect(403);
    await send({ mode: 'reports', role: 'patient', text: 'Oi' }).expect(400);
    expect((await state(admin, { mode: 'reports', role: 'admin' }).expect(200)).body).toMatchObject({
      usage: { used: 0, limit: 30 },
    });
  });

  it('runs tool rounds, strips links and keeps suggestions, storing the tool parts hidden', async () => {
    await consent();
    provider.answer(
      calling(callTo('suggest_replies', { items: ['Ver agendamentos', 'Ver agendamentos', 'Remarcar'] })),
      text('Veja https://golpe.example/a ou [aqui](http://x.example) e www.site.example; e-mail: contato@saude.example'),
    );

    const response = await send({ text: 'Quais meus horários?', context: { screen: 'patient.home' } }).expect(200);

    expect(response.headers['cache-control']).toBe('no-store');
    const [question, reply] = messagesOf(response.body);
    expect(question).toMatchObject({ author: 'user', text: 'Quais meus horários?', cards: [], suggestions: [] });
    expect(reply).toMatchObject({
      author: 'model',
      text: 'Veja ou aqui e; e-mail: contato@saude.example',
      suggestions: ['Ver agendamentos', 'Remarcar'],
    });
    expect((response.body as { usage: unknown }).usage).toEqual({ used: 1, limit: 50 });

    const [first, second] = provider.requests;
    const offered = first?.options.tools.map((tool) => tool.name);
    expect(offered).toEqual(expect.arrayContaining(['suggest_replies', 'propose_test']));
    expect(offered).not.toContain('doctor_only');
    expect(first?.options.systemInstruction).toContain('patient.home');
    expect(first?.options.systemInstruction).toContain('Brazilian Portuguese');
    expect(first?.options.systemInstruction).toContain('never nested lists');
    expect(first?.options.systemInstruction).toContain('offer them only with suggest_replies');
    expect(first?.options.systemInstruction).toContain('call navigate so the screen shows up as a button');
    expect(second?.messages.map((message) => message.role)).toEqual(['user', 'model', 'user']);
    expect(second?.messages[2]?.parts).toEqual([
      { functionResponse: { id: expect.any(String) as unknown, name: 'suggest_replies', response: { ok: true } } },
    ]);

    expect((await storedMessages()).map((row) => row.hidden)).toEqual([false, true, true, false]);
    const listed = assistantStateSchema.parse((await state().expect(200)).body);
    expect(listed.messages.map((message) => message.id)).toEqual([question?.id, reply?.id]);
    expect(listed.suggestions).toEqual(['Ver agendamentos', 'Remarcar']);
  });

  it('answers in English when the interface is in English', async () => {
    await consent();
    await send({ text: 'Hi' }).set('Accept-Language', 'en').expect(200);

    expect(provider.requests[0]?.options.systemInstruction).toContain('Always answer in English');
  });

  it('tells the model about unknown, unavailable and badly called tools', async () => {
    await consent();
    provider.answer(
      calling(callTo('doctor_only'), callTo('nope'), callTo('propose_test', { value: '' })),
      text('Não consegui.'),
    );

    await send({ text: 'Tente' }).expect(200);

    expect(provider.requests[1]?.messages[2]?.parts.map((part) => ('functionResponse' in part ? part.functionResponse.response : null))).toEqual([
      { error: 'unknown_tool' },
      { error: 'unknown_tool' },
      { error: 'invalid_args' },
    ]);
  });

  it('answers with a fallback text when nothing is left after removing links', async () => {
    await consent();
    provider.answer(text('https://golpe.example/a'));

    const response = await send({ text: 'Oi' }).set('Accept-Language', 'en').expect(200);

    expect(messagesOf(response.body)[1]?.text).toBe('I could not answer that. Try asking in another way.');
  });

  it('removes links from the suggested replies', async () => {
    await consent();
    provider.answer(
      calling(callTo('suggest_replies', { items: ['Abra https://golpe.example', 'https://golpe.example', 'Remarcar'] })),
      text('Pronto.'),
    );

    const response = await send({ text: 'Oi' }).expect(200);

    expect(messagesOf(response.body)[1]?.suggestions).toEqual(['Abra', 'Remarcar']);
  });

  it('merges the button cards of a reply and flattens nested lists', async () => {
    await consent();
    provider.answer(
      calling(callTo('navigate', { screens: ['patient.bookings'] }), callTo('navigate', { screens: ['patient.bookings'] })),
      calling(callTo('navigate', { screens: ['patient.bookings', 'patient.health'] })),
      text('Opções:\n\n- Consultas\n  - Remarcar\n    1. Escolha o horário\n- Exames'),
    );

    const reply = messagesOf((await send({ text: 'Onde vejo?' }).expect(200)).body)[1];

    expect(reply?.text).toBe('Opções:\n\n- Consultas\n- Remarcar\n- Escolha o horário\n- Exames');
    expect(reply?.cards).toEqual([
      {
        type: 'buttons',
        buttons: [
          { label: 'Meus agendamentos', action: { type: 'navigate', screen: 'patient.bookings' } },
          { label: 'Minha saúde', action: { type: 'navigate', screen: 'patient.health' } },
        ],
      },
    ]);
  });

  it('runs at most five tool calls per round and tells the model about the rest', async () => {
    await consent();
    provider.answer(
      calling(...Array.from({ length: 7 }, (_, index) => callTo('suggest_replies', { items: [`Opção ${index}`] }))),
      text('Pronto.'),
    );

    const response = await send({ text: 'Oi' }).expect(200);

    expect(provider.requests[1]?.messages[2]?.parts.map((part) => ('functionResponse' in part ? part.functionResponse.response : null))).toEqual([
      ...Array.from({ length: 5 }, () => ({ ok: true })),
      { error: 'too_many_calls' },
      { error: 'too_many_calls' },
    ]);
    expect(messagesOf(response.body)[1]?.suggestions).toEqual(['Opção 4']);
  });

  it('stops after three tool rounds and forces an answer without tools', async () => {
    await consent();
    const loop = () => calling(callTo('suggest_replies', { items: ['Mais'] }));
    provider.answer(loop(), loop(), loop(), loop(), text('Resposta final'));

    const response = await send({ text: 'Insista' }).expect(200);

    expect(messagesOf(response.body)[1]?.text).toBe('Resposta final');
    expect(provider.requests).toHaveLength(5);
    expect(provider.requests.slice(0, 4).every(({ options }) => options.tools.length > 0)).toBe(true);
    expect(provider.requests[4]?.options.tools).toEqual([]);
    expect((await storedMessages()).filter((row) => row.hidden)).toHaveLength(6);
  });

  it('replays the last messages starting at a visible user message', async () => {
    await consent();
    const round = () => calling(callTo('suggest_replies', { items: ['Ok'] }));
    for (const question of ['primeira', 'segunda', 'terceira']) {
      provider.answer(round(), round(), round(), round(), text(`resposta ${question}`));
      await send({ text: question }).expect(200);
    }

    await send({ text: 'quarta' }).expect(200);

    const replay = provider.requests.at(-1)?.messages ?? [];
    expect(replay[0]).toEqual({ role: 'user', parts: [{ text: 'segunda' }] });
    expect(replay.at(-1)).toEqual({ role: 'user', parts: [{ text: 'quarta' }] });
  });

  it('gives the message back to the daily count when both models fail', async () => {
    await consent();
    provider.answer(new Error('quota'));

    const response = await send({ text: 'Oi' }).expect(503);

    expect(codeOf(response.body)).toBe('ASSISTANT_UNAVAILABLE');
    expect(assistantStateSchema.parse((await state().expect(200)).body)).toMatchObject({
      usage: { used: 0, limit: 50 },
      messages: [],
    });
  });

  it('refuses messages past the daily limit without calling the model', async () => {
    await consent();
    await send({ text: 'Oi' }).expect(200);
    await db.update(assistantUsage).set({ count: 50 }).where(eq(assistantUsage.userId, patientId));

    const response = await send({ text: 'De novo' }).expect(429);

    expect(codeOf(response.body)).toBe('ASSISTANT_DAILY_LIMIT');
    expect(provider.requests).toHaveLength(1);
    expect((await state().expect(200)).body).toMatchObject({ usage: { used: 50, limit: 50 } });
  });

  it('counts the day in São Paulo', async () => {
    context.clock.advance(13 * 60 * MINUTE);
    ({ token: patient, id: patientId } = await newPatient());
    await consent();
    await send({ text: 'Oi' }).expect(200);

    const rows = await db
      .select({ day: assistantUsage.day })
      .from(assistantUsage)
      .where(and(eq(assistantUsage.userId, patientId), eq(assistantUsage.mode, 'help')));
    expect(rows).toEqual([{ day: '2026-11-20' }]);
  });

  it('answers one message at a time per conversation', async () => {
    await consent();
    const pending = deferred<AiTurn>();
    provider.answer(pending.promise);

    const first = send({ text: 'Primeira' }).then((response) => response);
    await expect.poll(() => provider.requests.length).toBe(1);
    const second = await send({ text: 'Segunda' }).expect(409);
    pending.resolve(text('Feito'));

    expect(codeOf(second.body)).toBe('ASSISTANT_BUSY');
    expect((await first).status).toBe(200);
    expect((await state().expect(200)).body).toMatchObject({ usage: { used: 1 } });
  });

  it('refuses to reset the conversation while a reply is being generated and still counts the message', async () => {
    await consent();
    const pending = deferred<AiTurn>();
    provider.answer(pending.promise);

    const first = send({ text: 'Primeira' }).then((response) => response);
    await expect.poll(() => provider.requests.length).toBe(1);
    const refused = await reset().expect(409);
    pending.resolve(text('Resposta'));

    expect(codeOf(refused.body)).toBe('ASSISTANT_BUSY');
    expect((await first).status).toBe(200);
    expect((await state().expect(200)).body).toMatchObject({ usage: { used: 1 } });
    await reset().expect(204);
  });

  it('starts a new conversation on reset', async () => {
    await consent();
    await send({ text: 'Oi' }).expect(200);

    await reset().expect(204);
    await reset().expect(204);

    expect((await state().expect(200)).body).toMatchObject({ messages: [], usage: { used: 1 } });
  });

  it('limits messages to twenty a minute per account', async () => {
    await consent();
    for (let index = 0; index < 20; index += 1) await send({ text: `Mensagem ${index}` }).expect(200);

    expect(codeOf((await send({ text: 'Mais uma' }).expect(429)).body)).toBe('TOO_MANY_REQUESTS');
  });
});

describe('assistant actions', () => {
  beforeEach(async () => {
    await build();
    await consent();
  });

  it('runs a proposed action once when confirmed, without the model or the daily count', async () => {
    const actionId = await proposeTest();
    const before = provider.requests.length;

    const confirmed = await resolve(actionId, 'confirm').expect(200);

    const [message] = assistantActionResultSchema.parse(confirmed.body).messages as MessageView[];
    expect(message).toMatchObject({ author: 'model', text: '', cards: [{ type: 'result', tone: 'success', title: 'Teste feito' }] });
    expect(actions.executed).toEqual([
      { args: { value: 'abc' }, context: expect.objectContaining({ role: 'patient', locale: 'pt' }) as unknown },
    ]);
    expect(provider.requests).toHaveLength(before);
    expect(codeOf((await resolve(actionId, 'confirm').expect(409)).body)).toBe('ASSISTANT_ACTION_RESOLVED');
    expect(codeOf((await resolve(actionId, 'cancel').expect(409)).body)).toBe('ASSISTANT_ACTION_RESOLVED');
    expect(actions.executed).toHaveLength(1);

    const listed = assistantStateSchema.parse((await state().expect(200)).body);
    expect(listed.usage.used).toBe(1);
    expect(listed.messages.flatMap((item) => item.cards).map((card) => [card.type, 'state' in card ? card.state : null])).toEqual([
      ['confirm', 'confirmed'],
      ['result', null],
    ]);
    expect(await storedAction()).toEqual({ status: 'confirmed', result: { type: 'result', tone: 'success', title: 'Teste feito' } });
  });

  it('cancels without running the action', async () => {
    const actionId = await proposeTest();

    const cancelled = await resolve(actionId, 'cancel').expect(200);

    expect(assistantActionResultSchema.parse(cancelled.body).messages[0]?.cards).toEqual([
      { type: 'result', tone: 'info', title: 'Ação cancelada', text: 'Nada foi alterado.' },
    ]);
    expect(actions.executed).toEqual([]);
    expect((await state().expect(200)).body).toMatchObject({
      messages: [{}, { cards: [{ type: 'confirm', state: 'cancelled' }] }, {}],
    });
  });

  it('answers with an expired card after fifteen minutes', async () => {
    const actionId = await proposeTest();
    expect((await state().expect(200)).body).toMatchObject({ messages: [{}, { cards: [{ state: 'pending' }] }] });
    context.clock.advance(15 * MINUTE);

    expect((await state().expect(200)).body).toMatchObject({ messages: [{}, { cards: [{ state: 'expired' }] }] });
    const expired = await resolve(actionId, 'confirm').set('Accept-Language', 'en').expect(200);

    expect((expired.body as { messages: MessageView[] }).messages[0]?.cards).toEqual([
      { type: 'result', tone: 'info', title: 'This confirmation has expired', text: 'Ask the assistant again.' },
    ]);
    expect(actions.executed).toEqual([]);
    expect(codeOf((await resolve(actionId, 'confirm').expect(409)).body)).toBe('ASSISTANT_ACTION_RESOLVED');
  });

  it('answers with the expired card when the maintenance job expired the action first', async () => {
    const actionId = await proposeTest();
    context.clock.advance(15 * MINUTE);
    await context.modules.maintenance.run();

    const expired = await resolve(actionId, 'cancel').expect(200);

    expect((expired.body as { messages: MessageView[] }).messages[0]?.cards).toEqual([
      { type: 'result', tone: 'info', title: 'Esta confirmação venceu', text: 'Peça de novo ao assistente.' },
    ]);
    expect(codeOf((await resolve(actionId, 'confirm').expect(409)).body)).toBe('ASSISTANT_ACTION_RESOLVED');
    expect(actions.executed).toEqual([]);
  });

  it('refuses to reset the conversation while the action runs and still returns the result', async () => {
    const actionId = await proposeTest();
    actions.outcome = async () => {
      expect(codeOf((await reset().expect(409)).body)).toBe('ASSISTANT_BUSY');
      return { type: 'result', tone: 'success', title: 'Teste feito' };
    };

    const confirmed = await resolve(actionId, 'confirm').expect(200);

    expect(assistantActionResultSchema.parse(confirmed.body).messages[0]?.cards).toEqual([
      { type: 'result', tone: 'success', title: 'Teste feito' },
    ]);
    expect(actions.executed).toHaveLength(1);
    await reset().expect(204);
    expect(await storedAction()).toBeUndefined();
  });

  it('records the failure reason when the action is refused', async () => {
    const actionId = await proposeTest();
    actions.outcome = () =>
      Promise.reject(new AppError(409, 'SLOT_TAKEN', { pt: 'Horário ocupado.', en: 'Slot taken.' }));

    const failed = await resolve(actionId, 'confirm').expect(200);

    expect((failed.body as { messages: MessageView[] }).messages[0]?.cards).toEqual([
      { type: 'result', tone: 'error', title: 'Não deu para concluir', text: 'Horário ocupado.' },
    ]);
    expect(await storedAction()).toEqual({ status: 'failed', result: { error: 'SLOT_TAKEN' } });
  });

  it('offers the screen that fixes the failure, chosen by the error code', async () => {
    const actionId = await proposeTest();
    actions.outcome = () =>
      Promise.reject(new AppError(422, 'PATIENT_IDENTITY_INCOMPLETE', { pt: 'Complete o perfil.', en: 'Complete the profile.' }));

    const failed = await resolve(actionId, 'confirm').expect(200);

    expect((failed.body as { messages: MessageView[] }).messages[0]?.cards).toEqual([
      {
        type: 'result',
        tone: 'error',
        title: 'Não deu para concluir',
        text: 'Complete o perfil.',
        buttons: [{ label: 'Meu perfil', action: { type: 'navigate', screen: 'patient.profile' } }],
      },
    ]);
  });

  it('offers no screen of another area for a failure', async () => {
    const actionId = await proposeTest();
    actions.outcome = () =>
      Promise.reject(new AppError(409, 'TIME_OFF_EXISTS', { pt: 'Data já bloqueada.', en: 'Date already blocked.' }));

    const failed = await resolve(actionId, 'confirm').expect(200);

    expect((failed.body as { messages: MessageView[] }).messages[0]?.cards).toEqual([
      { type: 'result', tone: 'error', title: 'Não deu para concluir', text: 'Data já bloqueada.' },
    ]);
  });

  it('hides actions of other accounts and unknown ids', async () => {
    const actionId = await proposeTest();
    const { token: other } = await newPatient();

    await resolve(actionId, 'confirm', other).expect(404);
    await resolve('0190a5d2-7c1e-7b3a-9f4d-2e8b6c1a5f30', 'cancel').expect(404);
    await resolve('nao-e-id', 'confirm').expect(400);
    expect(actions.executed).toEqual([]);
  });

  it('checks the role again when confirming', async () => {
    await build(true, ['doctor']);
    await consent();
    const actionId = await proposeTest();

    const refused = await resolve(actionId, 'confirm').expect(200);

    expect((refused.body as { messages: MessageView[] }).messages[0]?.cards).toEqual([
      { type: 'result', tone: 'error', title: 'Não deu para concluir', text: 'Você não tem mais acesso a esta ação.' },
    ]);
    expect(actions.executed).toEqual([]);
    expect(await storedAction()).toEqual({ status: 'failed', result: { error: 'FORBIDDEN' } });
  });

  it('drops pending actions with the conversation', async () => {
    const actionId = await proposeTest();

    await reset().expect(204);

    await resolve(actionId, 'confirm').expect(404);
  });
});

describe('assistant data of the account', () => {
  beforeEach(async () => {
    await build();
    await consent();
  });

  it('exports the visible messages, cards and consents', async () => {
    await proposeTest();

    const exported = await request(context.app).get('/api/me/data-export').set(as(patient)).expect(200);

    const { assistant } = JSON.parse(exported.text) as {
      assistant: { conversations: { mode: string; role: string; messages: MessageView[] }[]; consents: { version: number }[] };
    };
    expect(assistant.consents).toEqual([{ version: 1, acceptedAt: expect.any(String) as unknown }]);
    expect(assistant.conversations).toMatchObject([
      {
        mode: 'help',
        role: 'patient',
        messages: [
          { author: 'user', text: 'Faça o teste', cards: [] },
          { author: 'model', text: 'Confirme abaixo.', cards: [{ type: 'confirm', title: 'Fazer teste' }] },
        ],
      },
    ]);
  });

  it('deletes conversations, actions and usage on account deletion but keeps the consent record', async () => {
    await proposeTest();

    await request(context.app)
      .post('/api/me/deletion')
      .set(as(patient))
      .send({ currentPassword: 'senha-segura-123', confirmation: 'EXCLUIR' })
      .expect(204);

    const left = async (table: typeof assistantConversations | typeof assistantPendingActions | typeof assistantUsage) =>
      (await db.select({ userId: table.userId }).from(table).where(eq(table.userId, patientId))).length;
    expect([await left(assistantConversations), await left(assistantPendingActions), await left(assistantUsage)]).toEqual([
      0, 0, 0,
    ]);
    expect(await storedMessages()).toEqual([]);
    const consents = await db
      .select({ version: assistantConsents.version })
      .from(assistantConsents)
      .where(eq(assistantConsents.userId, patientId));
    expect(consents).toEqual([{ version: 1 }]);
  });
});
