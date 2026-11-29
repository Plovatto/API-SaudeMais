import { sql } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_GLOSSARY_ENTRIES } from '@/database/schema/translation-glossary.js';
import { TranslationGlossaryRepository } from '@/modules/translation-glossary/translation-glossary.repository.js';
import { GlossaryStore } from '@/modules/translation-glossary/translation-glossary.store.js';
import { builtInEntries, builtInGlossary, TranslationService, type Translator } from '@/translation/index.js';
import { anyText, as, buildUsersApp, login, registerAndLogin } from './support/users.js';

const ADMIN = { email: 'admin.glossario@saudemais.test', password: 'admin-segura-123' };
const MISSING = '00000000-0000-7000-8000-000000000000';
const PATH = '/api/admin/translation-glossary';

const engine = { calls: [] as string[] };

const translator: Translator = {
  version: 'glossary-test-1',
  translate: (text, _from, to) => {
    engine.calls.push(text);
    return Promise.resolve(`[${to}] ${text}`);
  },
  close: () => Promise.resolve(),
};

interface Item {
  id: string | null;
  builtInKey: string | null;
  origin: string;
  active: boolean;
  terms: { pt: string[]; en: string[]; es: string[] } | null;
  builtIn: { pt: string[]; en: string[]; es: string[] } | null;
  updatedAt: string | null;
}

interface Page {
  items: Item[];
  page: number;
  pageSize: number;
  total: number;
}

type Context = Awaited<ReturnType<typeof setup>>;

async function setup() {
  const context = await buildUsersApp({ translation: new TranslationService(translator) });
  await context.modules.users.bootstrap(ADMIN);
  const session = (await login(context.app, ADMIN).expect(200)).body as { token: string; user: { id: string } };
  const patient = await registerAndLogin(context.app);
  return { ...context, admin: session.token, adminId: session.user.id, patient };
}

let context: Context;

const call = (method: 'get' | 'post' | 'patch' | 'delete', path: string, body?: object, token = context.admin) => {
  const pending = request(context.app)[method](path).set(as(token));
  return body ? pending.send(body) : pending;
};

const tinnitus = { pt: ['zumbido'], en: ['tinnitus'], es: ['acúfeno'] };

const create = async (body: object) => (await call('post', PATH, body).expect(201)).body as Item;

const remove = (id: string | null) => call('delete', `${PATH}/${id ?? MISSING}`).expect(204);

const audited = async (action: string) =>
  (
    await context.db.execute<{ actor_id: string; entity_id: string; metadata: Record<string, unknown> }>(
      sql`select actor_id, entity_id, metadata from audit_logs where action = ${action} order by id`,
    )
  ).rows;

beforeAll(async () => {
  context = await setup();
}, 60_000);

beforeEach(async () => {
  await context.db.execute(sql`delete from translation_glossary_entries`);
  await context.modules.glossary.store.reload();
  engine.calls = [];
});

describe('translation glossary access', () => {
  it('requires a session and the admin role', async () => {
    await request(context.app).get(PATH).expect(401);
    await call('get', PATH, undefined, context.patient).expect(403);
    await call('post', PATH, { terms: tinnitus }, context.patient).expect(403);
    await call('patch', `${PATH}/${MISSING}`, { active: false }, context.patient).expect(403);
    await call('delete', `${PATH}/${MISSING}`, undefined, context.patient).expect(403);
  });
});

describe('translation glossary administration', () => {
  it('lists the built-in entries with search, origin filter and pagination', async () => {
    const all = (await call('get', `${PATH}?pageSize=50`).expect(200)).body as Page;
    expect(all.total).toBe(builtInEntries.size);
    expect(all.items).toHaveLength(50);

    const found = (await call('get', `${PATH}?search=CABECA`).expect(200)).body as Page;
    expect(found.items.map((item) => item.builtInKey)).toContain('dor-de-cabeca');
    expect(found.items.find((item) => item.builtInKey === 'dor-de-cabeca')).toMatchObject({
      id: null,
      origin: 'built_in',
      active: true,
      terms: { en: ['headache'] },
    });

    await create({ terms: tinnitus });
    const custom = (await call('get', `${PATH}?origin=custom`).expect(200)).body as Page;
    expect(custom).toMatchObject({ total: 1, items: [{ origin: 'custom', terms: tinnitus, builtIn: null }] });
  });

  it('creates an entry with normalized terms and audits it', async () => {
    const created = await create({ terms: { pt: ['  zumbido \t no   ouvido ', 'zumbido'], en: ['tinnitus'], es: ['acúfeno'] } });

    expect(created).toMatchObject({
      id: anyText,
      builtInKey: null,
      origin: 'custom',
      active: true,
      terms: { pt: ['zumbido no ouvido', 'zumbido'], en: ['tinnitus'], es: ['acúfeno'] },
    });
    expect(await audited('translation_glossary.created')).toContainEqual({
      actor_id: context.adminId,
      entity_id: created.id,
      metadata: { builtInKey: null, term: 'zumbido no ouvido', active: true },
    });
  });

  it.each([
    ['no terms', {}],
    ['an empty language', { terms: { ...tinnitus, en: [] } }],
    ['a blank term', { terms: { ...tinnitus, es: ['   '] } }],
    ['a term without letters', { terms: { ...tinnitus, es: ['--'] } }],
    ['a repeated term', { terms: { ...tinnitus, pt: ['zumbido', 'ZUMBÍDO'] } }],
    ['a missing language', { terms: { pt: ['zumbido'], en: ['tinnitus'] } }],
    ['terms for a disabled built-in', { builtInKey: 'dor-de-cabeca', active: false, terms: tinnitus }],
    ['a malformed key', { builtInKey: 'Dor de cabeça', active: false }],
    ['too long a term', { terms: { ...tinnitus, pt: ['a'.repeat(81)] } }],
    ['too many variants', { terms: { ...tinnitus, en: Array.from({ length: 9 }, (_, index) => `ringing ${index}`) } }],
  ])('refuses %s', async (_name, body) => {
    const response = await call('post', PATH, body);
    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('refuses a term already used in the same language, in the language of the request', async () => {
    await create({ terms: tinnitus });

    const response = await call('post', PATH, { terms: { pt: ['ruído'], en: ['Tinnitus'], es: ['ruido'] } }).set(
      'Accept-Language',
      'en',
    );

    expect(response.status).toBe(409);
    expect(response.body).toEqual({
      code: 'TERM_TAKEN',
      message: 'One of these terms is already in another glossary entry in the same language.',
      fields: { terms: 'One of these terms is already in another glossary entry in the same language.' },
    });
  });

  it('overrides or disables a built-in entry once and refuses unknown keys', async () => {
    const disabled = await create({ builtInKey: 'dor-de-cabeca', active: false });
    expect(disabled).toMatchObject({ origin: 'override', active: false, terms: null, builtIn: { en: ['headache'] } });

    const again = await call('post', PATH, { builtInKey: 'dor-de-cabeca', terms: tinnitus });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: 'BUILT_IN_OVERRIDDEN', fields: { builtInKey: anyText } });

    const unknown = await call('post', PATH, { builtInKey: 'termo-que-nao-existe', active: false });
    expect(unknown.status).toBe(422);
    expect(unknown.body).toMatchObject({ code: 'UNKNOWN_BUILT_IN' });

    const listed = (await call('get', `${PATH}?search=cefaleia`).expect(200)).body as Page;
    expect(listed.items).toEqual([expect.objectContaining({ id: disabled.id, origin: 'override', active: false })]);
  });

  it('updates terms and activity, keeping a disabled built-in without terms', async () => {
    const override = await create({
      builtInKey: 'dor-de-cabeca',
      terms: { pt: ['dor de cabeça'], en: ['head pain'], es: ['dolor de cabeza'] },
    });

    const renamed = (await call('patch', `${PATH}/${override.id}`, { terms: { ...tinnitus, pt: ['dor de cabeça'] } }).expect(200))
      .body as Item;
    expect(renamed.terms).toEqual({ ...tinnitus, pt: ['dor de cabeça'] });

    const disabled = (await call('patch', `${PATH}/${override.id}`, { active: false }).expect(200)).body as Item;
    expect(disabled).toMatchObject({ active: false, terms: null });

    const termsOnly = await call('patch', `${PATH}/${override.id}`, { terms: tinnitus }).set('Accept-Language', 'en');
    expect(termsOnly.status).toBe(400);
    expect(termsOnly.body).toMatchObject({
      fields: { terms: 'This built-in entry is disabled; send `active: true` with the terms to use them.' },
    });

    const reactivated = await call('patch', `${PATH}/${override.id}`, { active: true });
    expect(reactivated.status).toBe(400);
    expect(reactivated.body).toMatchObject({ fields: { terms: anyText } });

    await call('patch', `${PATH}/${override.id}`, { active: false, terms: tinnitus }).expect(400);
    await call('patch', `${PATH}/${override.id}`, {}).expect(400);
    await call('patch', `${PATH}/${MISSING}`, { active: false }).expect(404);
    expect((await audited('translation_glossary.updated')).filter((row) => row.entity_id === override.id)).toHaveLength(2);
  });

  it('refuses taking the term of another entry on update', async () => {
    await create({ terms: tinnitus });
    const other = await create({ terms: { pt: ['ruído'], en: ['noise'], es: ['ruido'] } });

    const response = await call('patch', `${PATH}/${other.id}`, { terms: { ...tinnitus, pt: ['ruído'] } });

    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({ code: 'TERM_TAKEN' });
  });

  it('deletes an entry, audits it and answers 404 afterwards', async () => {
    const created = await create({ terms: tinnitus });

    await remove(created.id);

    await call('delete', `${PATH}/${created.id}`).expect(404);
    expect(await audited('translation_glossary.deleted')).toContainEqual({
      actor_id: context.adminId,
      entity_id: created.id,
      metadata: { builtInKey: null, term: 'zumbido' },
    });
  });

  it(`accepts at most ${MAX_GLOSSARY_ENTRIES} administrator entries`, async () => {
    await context.db.execute(
      sql`insert into translation_glossary_entries (active) select false from generate_series(1, ${MAX_GLOSSARY_ENTRIES})`,
    );

    const response = await call('post', PATH, { terms: tinnitus });

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({ code: 'GLOSSARY_LIMIT_REACHED' });
  });
});

describe('glossary in machine translations', () => {
  const visible = async () => {
    const response = await call('get', '/api/announcements?role=patient', undefined, context.patient)
      .set('Accept-Language', 'en')
      .expect(200);
    await context.modules.freeText.settled();
    await context.modules.prefill.settled();
    return (response.body as { items: { title: string }[] }).items.map((item) => item.title);
  };

  const announce = (title: string, translations?: object) =>
    call('post', '/api/admin/announcements', {
      title,
      body: 'Atendimento no posto central durante a semana.',
      audienceRoles: ['patient'],
      ...(translations && { translations }),
    }).expect(201);

  beforeAll(async () => {
    await announce('Atendimento para dor de cabeça e zumbido');
    await announce('Vacinação contra a gripe na unidade');
    await announce('Mutirão de exames', { en: { title: 'Exam drive', body: 'Care at the central clinic during the week.' } });
    await context.modules.prefill.settled();
  });

  const titles = async () => [...(await visible())].sort();

  it('uses custom, overridden and disabled entries and re-translates only the affected texts', async () => {
    expect(await titles()).toContain('[en] Atendimento para headache e zumbido');
    expect(await titles()).toContain('[en] Atendimento para headache e zumbido');
    expect(engine.calls.filter((text) => text.includes('Vacinação'))).toHaveLength(0);
    engine.calls = [];

    const custom = await create({ terms: tinnitus });
    expect(await titles()).toContain('[en] Atendimento para headache e tinnitus');
    expect(engine.calls.some((text) => text.includes('zumbido'))).toBe(true);
    expect(engine.calls.some((text) => text.includes('Vacinação'))).toBe(false);

    const override = await create({
      builtInKey: 'dor-de-cabeca',
      terms: { pt: ['dor de cabeça'], en: ['head pain'], es: ['dolor de cabeza'] },
    });
    expect(await titles()).toContain('[en] Atendimento para head pain e tinnitus');

    await call('patch', `${PATH}/${override.id}`, { active: false }).expect(200);
    expect(await titles()).toContain('[en] Atendimento para dor de cabeça e tinnitus');

    await remove(override.id);
    await remove(custom.id);
    expect(await titles()).toContain('[en] Atendimento para headache e zumbido');
    expect(await titles()).toContain('Exam drive');
    expect(engine.calls.some((text) => text.includes('Mutirão'))).toBe(false);
  });

  it('stores the digest of the glossary used with each machine translation', async () => {
    await visible();
    const hashes = async () =>
      (
        await context.db.execute<{ glossary_hash: string }>(
          sql`select ct.glossary_hash from content_translations ct join announcements a on a.id = ct.entity_id
              where ct.origin = 'machine' and ct.field = 'title' and a.title like 'Atendimento%'`,
        )
      ).rows.map((row) => row.glossary_hash);
    const before = await hashes();

    await create({ terms: tinnitus });
    await visible();

    expect(before).toHaveLength(1);
    expect(await hashes()).toEqual([expect.not.stringMatching(before[0] ?? '')]);
  });

  it('keeps machine translations stored before the glossary hash existed until a used entry changes', async () => {
    await visible();
    await context.db.execute(sql`update content_translations set glossary_hash = null where origin = 'machine'`);
    engine.calls = [];

    await visible();
    expect(engine.calls).toEqual([]);

    await create({ terms: tinnitus });
    expect(await titles()).toContain('[en] Atendimento para headache e tinnitus');
    expect(engine.calls.some((text) => text.includes('Vacinação'))).toBe(false);
  });

  it('retries the first glossary load sooner than the check interval', async () => {
    const repository = new TranslationGlossaryRepository(context.db);
    const snapshot = vi.spyOn(repository, 'snapshot').mockRejectedValueOnce(new Error('database down'));
    const store = new GlossaryStore(repository, context.clock);
    await create({ terms: tinnitus });

    expect(await store.current()).toBe(builtInGlossary);
    context.clock.advance(1_000);

    expect((await store.current()).version).not.toBe(builtInGlossary.version);
    expect(snapshot).toHaveBeenCalledTimes(2);
  });

  it('lets a reviewed translation replace a machine one', async () => {
    const created = (await announce('Plantão para enxaqueca no sábado')).body as { id: string };
    expect(await titles()).toContain('[en] Plantão para migraine no sábado');

    await call('patch', `/api/admin/announcements/${created.id}`, {
      translations: { en: { title: 'Saturday migraine clinic' } },
    }).expect(200);

    expect(await titles()).toContain('Saturday migraine clinic');
  });

  it('picks up changes made by another server after the check interval', async () => {
    const other = new GlossaryStore(new TranslationGlossaryRepository(context.db), context.clock);
    const before = await other.current();

    await create({ terms: tinnitus });
    expect((await other.current()).version).toBe(before.version);
    context.clock.advance(10_000);

    await vi.waitFor(async () => expect((await other.current()).version).not.toBe(before.version));
  });
});
