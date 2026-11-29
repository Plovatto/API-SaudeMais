import { sql } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { TranslationService, type Translator } from '@/translation/index.js';
import { buildTestApp } from './support/build-test-app.js';
import { createTestDb } from './support/create-test-db.js';
import { fixedClock } from './support/fixed-clock.js';
import { as, login, registerAndLogin, START } from './support/users.js';

const ADMIN = { email: 'admin@saudemais.test', password: 'admin-segura-123' };

const bracketTranslator: Translator = {
  version: 'bracket-1',
  translate: (text, _from, to) => Promise.resolve(`[${to}] ${text}`),
  close: () => Promise.resolve(),
};

interface Translated {
  id: string;
  name: string;
  preparationNotes?: string | null;
  sourceLocale: string;
  translations: Record<string, Record<string, string>>;
  staleTranslations: { locale: string; field: string }[];
}

async function setup(translator?: Translator) {
  const db = await createTestDb();
  const { app, modules } = buildTestApp(
    {},
    { db, clock: fixedClock(START), ...(translator && { translation: new TranslationService(translator) }) },
  );
  await modules.users.bootstrap(ADMIN);
  const admin = ((await login(app, ADMIN).expect(200)).body as { token: string }).token;
  const patient = await registerAndLogin(app);
  return { db, app, admin, patient };
}

type Context = Awaited<ReturnType<typeof setup>>;
let context: Context;

beforeAll(async () => {
  context = await setup();
}, 60_000);

const send = (
  method: 'get' | 'post' | 'patch' | 'put',
  path: string,
  { body, locale = 'pt-BR', token = context.admin }: { body?: object; locale?: string; token?: string } = {},
) => {
  const pending = request(context.app)[method](path).set(as(token)).set('Accept-Language', locale);
  return body ? pending.send(body) : pending;
};

let sequence = 0;
const unique = (name: string) => `${name} ${++sequence}`;

const createSpecialty = async (name: string, en?: string) =>
  (
    await send('post', '/api/admin/specialties', {
      body: { name, council: 'CRM', ...(en && { translations: { en: { name: en } } }) },
    }).expect(201)
  ).body as Translated;

const createExamType = async (body: object) =>
  (
    await send('post', '/api/admin/exam-types', {
      body: { code: `exame_${++sequence}`, name: unique('Exame'), kind: 'lab', durationMin: 10, ...body },
    }).expect(201)
  ).body as Translated;

const createUnit = async () =>
  (
    await send('post', '/api/admin/units', {
      body: { name: unique('Unidade Leste'), address: 'Rua A, 100', phone: '+551133334444' },
    }).expect(201)
  ).body as Translated;

const rows = async (id: string, db = context.db) =>
  (
    await db.execute<{ field: string; locale: string; origin: string; text: string }>(
      sql`select field, locale, origin, text from content_translations where entity_id = ${id} order by field, locale`,
    )
  ).rows;

describe('catalog translations', () => {
  it('lists the reviewed translation in the language of the request and the original otherwise', async () => {
    const created = await createSpecialty(unique('Cardiologia Pediátrica'), 'Pediatric Cardiology');

    const english = (await send('get', '/api/specialties', { locale: 'en' }).expect(200)).body as Translated[];
    const portuguese = (await send('get', '/api/specialties').expect(200)).body as Translated[];

    expect(english.find(({ id }) => id === created.id)).toEqual({
      id: created.id,
      name: 'Pediatric Cardiology',
      council: 'CRM',
      appointmentDurationMin: 30,
      isActive: true,
    });
    expect(portuguese.find(({ id }) => id === created.id)?.name).toBe(created.name);
    expect(created).toMatchObject({
      sourceLocale: 'pt',
      translations: { pt: { name: created.name }, en: { name: 'Pediatric Cardiology' } },
      staleTranslations: [],
    });
  });

  it('orders the active lists by the name in the language of the request', async () => {
    const first = await createSpecialty(unique('Zzz Alergia'), 'Aaa Allergy');

    const english = (await send('get', '/api/specialties', { locale: 'en' }).expect(200)).body as Translated[];
    const portuguese = (await send('get', '/api/specialties').expect(200)).body as Translated[];

    expect(english[0]?.id).toBe(first.id);
    expect(portuguese.at(-1)?.id).toBe(first.id);
  });

  it('searches the admin listing in the original and in the translations, ignoring accents', async () => {
    const created = await createSpecialty(unique('Coração Avançado'), 'Advanced Heart');
    const search = async (term: string, locale = 'pt-BR') =>
      ((await send('get', `/api/admin/specialties?search=${encodeURIComponent(term)}`, { locale }).expect(200)).body as {
        items: Translated[];
        total: number;
      });

    expect((await search('advanced heart')).items.map(({ id }) => id)).toEqual([created.id]);
    expect((await search('coracao avanc')).items.map(({ id }) => id)).toEqual([created.id]);
    expect(await search('100%')).toMatchObject({ items: [], total: 0 });
    expect((await search('heart', 'en')).items[0]).toMatchObject({ id: created.id, name: 'Advanced Heart' });
  });

  it('flags a reviewed translation as stale when the original changes and refreshes it when saved again', async () => {
    const created = await createExamType({
      preparationNotes: 'Jejum de 8 horas.',
      translations: { en: { name: 'Glucose test', preparationNotes: '8-hour fast.' } },
    });

    const changed = (
      await send('patch', `/api/admin/exam-types/${created.id}`, { body: { preparationNotes: 'Jejum de 12 horas.' } }).expect(
        200,
      )
    ).body as Translated;
    const shown = (await send('get', '/api/exam-types', { locale: 'en' }).expect(200)).body as Translated[];

    expect(changed.staleTranslations).toEqual([{ locale: 'en', field: 'preparationNotes' }]);
    expect(shown.find(({ id }) => id === created.id)?.preparationNotes).toBe('8-hour fast.');

    const reviewed = (
      await send('patch', `/api/admin/exam-types/${created.id}`, {
        body: { translations: { en: { preparationNotes: '12-hour fast.' } } },
      }).expect(200)
    ).body as Translated;

    expect(reviewed.staleTranslations).toEqual([]);
    expect(reviewed.translations.en).toEqual({ name: 'Glucose test', preparationNotes: '12-hour fast.' });
  });

  it('keeps a translation sent with the rename that changes the original', async () => {
    const created = await createSpecialty(unique('Ortopedia'), 'Orthopedics');
    const renamed = unique('Ortopedia Infantil');

    const updated = (
      await send('patch', `/api/admin/specialties/${created.id}`, {
        body: { name: renamed, translations: { en: { name: 'Pediatric Orthopedics' } } },
      }).expect(200)
    ).body as Translated;

    expect(updated).toMatchObject({
      name: renamed,
      translations: { pt: { name: renamed }, en: { name: 'Pediatric Orthopedics' } },
      staleTranslations: [],
    });
  });

  it('drops every translation of the preparation when the original preparation is removed', async () => {
    const created = await createExamType({
      preparationNotes: 'Retire objetos de metal.',
      translations: { en: { preparationNotes: 'Remove metal objects.' } },
    });

    const updated = (
      await send('patch', `/api/admin/exam-types/${created.id}`, { body: { preparationNotes: null } }).expect(200)
    ).body as Translated;

    expect(updated.preparationNotes).toBeNull();
    expect(await rows(created.id)).toEqual([]);
  });

  it('saves the main fields as the translation when the admin works in another language', async () => {
    const original = unique('Pneumologia');
    const created = await createSpecialty(original);

    const updated = (
      await send('patch', `/api/admin/specialties/${created.id}`, { body: { name: 'Pulmonology' }, locale: 'en' }).expect(
        200,
      )
    ).body as Translated;

    expect(updated).toMatchObject({
      name: 'Pulmonology',
      sourceLocale: 'pt',
      translations: { pt: { name: original }, en: { name: 'Pulmonology' } },
    });
    const audit = await context.db.execute<{ metadata: unknown }>(
      sql`select metadata from audit_logs where entity_id = ${created.id} and action = 'specialty.updated'`,
    );
    expect(audit.rows).toEqual([{ metadata: { fields: ['translations'] } }]);
  });

  it('creates in English as the original language and shows it until a Portuguese text is reviewed', async () => {
    const name = unique('Sleep Medicine');
    const created = (
      await send('post', '/api/admin/specialties', { body: { name, council: 'CRM' }, locale: 'en' }).expect(201)
    ).body as Translated;
    const shown = async () =>
      ((await send('get', '/api/specialties').expect(200)).body as Translated[]).find(({ id }) => id === created.id)?.name;

    expect(created.sourceLocale).toBe('en');
    expect(await shown()).toBe(name);

    await send('patch', `/api/admin/specialties/${created.id}`, {
      body: { translations: { pt: { name: 'Medicina do Sono' } } },
      locale: 'en',
    }).expect(200);

    expect(await shown()).toBe('Medicina do Sono');
  });

  it('removes a translation with null and falls back to the original', async () => {
    const created = await createSpecialty(unique('Geriatria'), 'Geriatrics');

    const updated = (
      await send('patch', `/api/admin/specialties/${created.id}`, { body: { translations: { en: { name: null } } } }).expect(
        200,
      )
    ).body as Translated;

    expect(updated.translations).toEqual({ pt: { name: created.name } });
    expect(await rows(created.id)).toEqual([]);
  });

  it('refuses a translation in the language of the request, an empty original and an oversized text', async () => {
    const created = await createSpecialty(unique('Urologia'));

    const own = await send('patch', `/api/admin/specialties/${created.id}`, {
      body: { translations: { pt: { name: 'Outro' } } },
    });
    const emptied = await send('patch', `/api/admin/specialties/${created.id}`, {
      body: { translations: { pt: { name: null } } },
      locale: 'en',
    });
    const oversized = await send('patch', `/api/admin/specialties/${created.id}`, {
      body: { translations: { en: { name: 'x'.repeat(81) } } },
    });

    expect(own.status).toBe(400);
    expect(own.body).toMatchObject({ fields: { 'translations.pt': expect.any(String) as unknown } });
    expect(emptied.status).toBe(400);
    expect(oversized.status).toBe(400);
  });

  it('treats a blank translation as removing it, on create and on update', async () => {
    const created = await createExamType({
      preparationNotes: 'Jejum de 2 horas.',
      translations: { en: { name: 'Short fast test', preparationNotes: '' } },
    });

    expect(await rows(created.id)).toEqual([
      { field: 'name', locale: 'en', origin: 'human', text: 'Short fast test' },
    ]);

    await send('patch', `/api/admin/exam-types/${created.id}`, {
      body: { translations: { en: { preparationNotes: '2-hour fast.' } } },
    }).expect(200);
    const updated = (
      await send('patch', `/api/admin/exam-types/${created.id}`, {
        body: { translations: { en: { name: '   ', preparationNotes: '  ' } } },
      }).expect(200)
    ).body as Translated;

    expect(updated.translations).toEqual({ pt: { name: created.name, preparationNotes: 'Jejum de 2 horas.' } });
    expect(await rows(created.id)).toEqual([]);
  });

  it('refuses to translate a field whose original is empty or emptied in the same request', async () => {
    const empty = await send('post', '/api/admin/exam-types', {
      body: {
        code: `exame_${++sequence}`,
        name: unique('Exame'),
        kind: 'lab',
        durationMin: 10,
        translations: { en: { preparationNotes: 'No preparation.' } },
      },
    });
    const created = await createExamType({ preparationNotes: 'Jejum de 3 horas.' });
    const emptied = await send('patch', `/api/admin/exam-types/${created.id}`, {
      body: { preparationNotes: null, translations: { en: { preparationNotes: '3-hour fast.' } } },
    });

    expect(empty.status).toBe(400);
    expect(empty.body).toMatchObject({ fields: { 'translations.en.preparationNotes': expect.any(String) as unknown } });
    expect(emptied.status).toBe(400);
    expect(emptied.body).toMatchObject({ fields: { 'translations.en.preparationNotes': expect.any(String) as unknown } });
    expect((await send('get', `/api/admin/exam-types?search=${encodeURIComponent(created.name)}`).expect(200)).body).toMatchObject({
      items: [{ id: created.id, preparationNotes: 'Jejum de 3 horas.' }],
    });
  });

  it('invalidates machine translations of a field whose original changes, keeping reviewed ones', async () => {
    const created = await createExamType({ preparationNotes: 'Jejum de 4 horas.' });
    await context.db.execute(
      sql`insert into content_translations (entity_type, entity_id, field, locale, text, origin, source_locale, source_hash)
          values ('exam_type', ${created.id}, 'name', 'en', 'Machine name', 'machine', 'pt', ${'0'.repeat(64)}),
                 ('exam_type', ${created.id}, 'preparation_notes', 'en', 'Machine prep', 'machine', 'pt', ${'0'.repeat(64)})`,
    );

    await send('patch', `/api/admin/exam-types/${created.id}`, { body: { name: unique('Exame renomeado') } }).expect(200);

    expect(await rows(created.id)).toEqual([
      { field: 'preparation_notes', locale: 'en', origin: 'machine', text: 'Machine prep' },
    ]);

    await send('patch', `/api/admin/exam-types/${created.id}`, {
      body: { translations: { en: { preparationNotes: 'Reviewed prep' } } },
    }).expect(200);

    expect(await rows(created.id)).toEqual([
      { field: 'preparation_notes', locale: 'en', origin: 'human', text: 'Reviewed prep' },
    ]);
  });

  it('shows the exam offers of a unit with the exam name in the language of the request', async () => {
    const exam = await createExamType({ translations: { en: { name: 'Urine test' } } });
    const unit = await createUnit();
    await send('put', `/api/admin/units/${unit.id}/exam-offers/${exam.id}`, {
      body: { capacityPerSlot: 2 },
    }).expect(200);

    const offers = (await send('get', `/api/admin/units/${unit.id}/exam-offers`, { locale: 'en' }).expect(200)).body as {
      examTypeName: string;
    }[];

    expect(offers.map(({ examTypeName }) => examTypeName)).toEqual(['Urine test']);
  });
});

describe('translation storage', () => {
  it.each([
    ['specialties', 'specialty', () => createSpecialty(unique('Removida'))],
    ['units', 'unit', createUnit],
    ['exam_types', 'exam_type', () => createExamType({})],
  ])('deletes the translations of a removed %s row', async (table, entity, create) => {
    const row = await create();
    await context.db.execute(
      sql`insert into content_translations (entity_type, entity_id, field, locale, text, origin, source_locale, source_hash)
          values (${entity}, ${row.id}, 'name', 'en', 'Removed', 'human', 'pt', ${'a'.repeat(64)})`,
    );

    await context.db.execute(sql`delete from ${sql.identifier(table)} where id = ${row.id}`);

    expect(await rows(row.id)).toEqual([]);
  });

  it('never lets the original language of a row change', async () => {
    const created = await createSpecialty(unique('Reumatologia'));

    await expect(
      context.db.execute(sql`update specialties set source_locale = 'en' where id = ${created.id}`),
    ).rejects.toMatchObject({ cause: { message: 'specialties.source_locale is immutable' } });
  });

  it('refuses a translation in the original language or for a field the entity does not translate', async () => {
    const created = await createSpecialty(unique('Hematologia'));
    const insert = (field: string, locale: string) =>
      context.db.execute(
        sql`insert into content_translations (entity_type, entity_id, field, locale, text, origin, source_locale, source_hash)
            values ('specialty', ${created.id}, ${field}, ${locale}, 'Texto', 'human', 'pt', ${'b'.repeat(64)})`,
      );

    await expect(insert('name', 'pt')).rejects.toThrow();
    await expect(insert('body', 'en')).rejects.toThrow();
  });
});

describe('translation suggestions', () => {
  let translated: Context;

  beforeAll(async () => {
    translated = await setup(bracketTranslator);
  }, 60_000);

  const suggest = (body: object, token = translated.admin) =>
    request(translated.app).post('/api/admin/translations/suggest').set(as(token)).send(body);

  it('suggests a machine translation for the administrator to review', async () => {
    const response = await suggest({ text: 'Jejum de oito horas antes do exame.', from: 'pt', to: 'en' }).expect(200);

    expect(response.body).toEqual({ text: expect.stringMatching(/^\[en\] /) as unknown, from: 'pt' });
    expect(await rows('00000000-0000-7000-8000-000000000000', translated.db)).toEqual([]);
  });

  it('suggests a translation for shouted text, shouted back', async () => {
    const response = await suggest({ text: 'EU QUERO REMARCAR O EXAME', from: 'pt', to: 'en' }).expect(200);

    expect(response.body).toEqual({ text: '[EN] EU QUERO REMARCAR O EXAME', from: 'pt' });
  });

  it('answers null when automatic translation is off', async () => {
    const response = await request(context.app)
      .post('/api/admin/translations/suggest')
      .set(as(context.admin))
      .send({ text: 'Jejum de oito horas antes do exame.', to: 'en' })
      .expect(200);

    expect(response.body).toEqual({ text: null, from: 'pt' });
  });

  it('is for administrators only and validates the languages', async () => {
    const anonymous = await request(translated.app)
      .post('/api/admin/translations/suggest')
      .send({ text: 'Olá', to: 'en' })
      .expect(401);
    const admin = await suggest({ text: 'Olá', to: 'en' }).expect(200);
    expect(String(admin.headers.ratelimit)).toContain('"30-in-1min"');
    expect(String(anonymous.headers.ratelimit)).not.toContain('"30-in-1min"');
    await suggest({ text: 'Olá', to: 'en' }, translated.patient).expect(403);
    await suggest({ text: 'Olá', from: 'en', to: 'en' }).expect(400);
    await suggest({ text: '', to: 'en' }).expect(400);
    await suggest({ text: 'Olá', to: 'es' }).expect(400);
  });
});
