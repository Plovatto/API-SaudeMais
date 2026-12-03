import { and, eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { specialties } from '@/database/schema/catalog.js';
import { contentTranslations } from '@/database/schema/content-translations.js';
import { contentHash } from '@/modules/content-translations/content-translations.texts.js';
import {
  catalogEntries,
  generatedGlossary,
  type CatalogName,
  type CatalogNameTranslation,
} from '@/modules/translation-glossary/translation-glossary.generation.js';
import { TranslationGlossaryRepository } from '@/modules/translation-glossary/translation-glossary.repository.js';
import { GlossaryStore } from '@/modules/translation-glossary/translation-glossary.store.js';
import { builtInGlossary, glossary, type Glossary } from '@/translation/glossary/index.js';
import { TranslationService, translationLanguages, type Translator } from '@/translation/index.js';
import { as, buildUsersApp, createAdmin, registerAndLogin } from './support/users.js';

const englishOf = (source: Glossary, text: string) => source.matches(text, 'pt').map((match) => match.entry.en[0]);

const name = (
  entity: CatalogName['entity'],
  id: string,
  text: string,
  sourceLocale: CatalogName['sourceLocale'] = 'pt',
): CatalogName => ({ entity, id, name: text, sourceLocale });

const translated = (
  entity: string,
  id: string,
  locale: CatalogNameTranslation['locale'],
  text: string,
  source: string,
  origin: CatalogNameTranslation['origin'] = 'human',
): CatalogNameTranslation => ({ entity, id, locale, text, origin, sourceHash: contentHash(source) });

describe('catalog glossary entries', () => {
  it('pairs each catalog name with its reviewed translation in the other language', () => {
    const entries = catalogEntries({
      names: [name('specialty', 's1', 'Otorrinolaringologia'), name('unit', 'u1', 'Riverside  Clinic', 'en')],
      translations: [
        translated('specialty', 's1', 'en', 'Otorhinolaryngology', 'Otorrinolaringologia'),
        translated('unit', 'u1', 'pt', ' Clínica Beira-Rio ', 'Riverside  Clinic'),
      ],
    });

    expect(entries).toEqual([
      { pt: ['Otorrinolaringologia'], en: ['Otorhinolaryngology'] },
      { pt: ['Clínica Beira-Rio'], en: ['Riverside Clinic'] },
    ]);
  });

  it('skips machine, outdated, blank and unrelated translations instead of guessing a counterpart', () => {
    const entries = catalogEntries({
      names: [
        name('specialty', 's1', 'Medicina do Sono'),
        name('specialty', 's2', 'Geriatria'),
        name('specialty', 's3', 'Mastologia'),
        name('exam_type', 'e1', 'Audiometria'),
        name('unit', 'u1', 'Unidade Norte'),
      ],
      translations: [
        translated('specialty', 's1', 'en', 'Sleep Medicine', 'Medicina do Sono', 'machine'),
        translated('specialty', 's2', 'en', 'Geriatrics', 'Gerontologia'),
        translated('specialty', 's3', 'en', '   ', 'Mastologia'),
        translated('unit', 'e1', 'en', 'Audiometry', 'Audiometria'),
        translated('unit', 'u1', 'pt', 'Unidade Norte', 'Unidade Norte'),
      ],
    });

    expect(entries).toEqual([]);
  });
});

describe('generated glossary', () => {
  const catalog = {
    names: [name('specialty', 's1', 'Otorrinolaringologia'), name('exam_type', 'e1', 'Hemograma completo')],
    translations: [
      translated('specialty', 's1', 'en', 'Otorhinolaryngology', 'Otorrinolaringologia'),
      translated('exam_type', 'e1', 'en', 'Full blood panel', 'Hemograma completo'),
    ],
  };

  it('adds the exam analytes and the reviewed catalog names after the curated entries', () => {
    const generated = generatedGlossary(catalog);

    expect(englishOf(generated, 'Otorrinolaringologia')).toEqual(['Otorhinolaryngology']);
    expect(englishOf(generated, 'Neutrófilos')).toEqual(['Neutrophils']);
    expect(englishOf(builtInGlossary, 'Otorrinolaringologia e neutrófilos')).toEqual([]);
    expect(generated.entries.slice(0, glossary.length)).toEqual(glossary);
  });

  it('lets the curated entry win when a generated one shares a term', () => {
    const generated = generatedGlossary(catalog);

    expect(englishOf(generated, 'hemograma completo')).toEqual(englishOf(builtInGlossary, 'hemograma completo'));
    expect(generated.entries.some((entry) => entry.en.includes('Full blood panel'))).toBe(false);
  });

  it('only speaks Portuguese and English', () => {
    expect(translationLanguages).toEqual(['pt', 'en']);
    for (const entry of generatedGlossary(catalog).entries) expect(Object.keys(entry).sort()).toEqual(['en', 'pt']);
  });
});

describe('glossary store', () => {
  let context: Awaited<ReturnType<typeof buildUsersApp>>;
  let repository: TranslationGlossaryRepository;

  const addSpecialty = async (specialtyName: string, isActive = true) => {
    const [row] = await context.db
      .insert(specialties)
      .values({ name: specialtyName, council: 'CRM', isActive })
      .returning({ id: specialties.id });
    if (!row) throw new Error('Specialty was not created');
    return row.id;
  };

  const translateName = (id: string, source: string, text: string, origin: 'human' | 'machine' = 'human') =>
    context.db.insert(contentTranslations).values({
      entityType: 'specialty',
      entityId: id,
      field: 'name',
      locale: 'en',
      text,
      origin,
      sourceLocale: 'pt',
      sourceHash: contentHash(source),
    });

  beforeAll(async () => {
    context = await buildUsersApp();
    repository = new TranslationGlossaryRepository(context.db);
  }, 60_000);

  beforeEach(async () => {
    await context.db.execute(sql`delete from content_translations`);
    await context.db.execute(sql`delete from specialties`);
  });

  it('builds the glossary from active catalog names with reviewed translations only', async () => {
    await translateName(await addSpecialty('Otorrinolaringologia'), 'Otorrinolaringologia', 'Otorhinolaryngology');
    await translateName(await addSpecialty('Medicina do Sono'), 'Medicina do Sono', 'Sleep Medicine', 'machine');
    await translateName(await addSpecialty('Geriatria', false), 'Geriatria', 'Geriatrics');

    const current = await new GlossaryStore(repository, context.clock).current();

    expect(englishOf(current, 'Otorrinolaringologia, medicina do sono e geriatria')).toEqual(['Otorhinolaryngology']);
  });

  it('changes the fingerprint for catalog names and reviewed translations, not for machine ones', async () => {
    const sleep = await addSpecialty('Medicina do Sono');
    const empty = await repository.fingerprint();

    await translateName(sleep, 'Medicina do Sono', 'Sleep Medicine', 'machine');
    expect(await repository.fingerprint()).toBe(empty);

    await context.db
      .update(contentTranslations)
      .set({ origin: 'human' })
      .where(and(eq(contentTranslations.entityId, sleep), eq(contentTranslations.locale, 'en')));
    const reviewed = await repository.fingerprint();
    expect(reviewed).not.toBe(empty);

    await context.db.update(specialties).set({ name: 'Medicina do Sono e Vigília' }).where(eq(specialties.id, sleep));
    expect(await repository.fingerprint()).not.toBe(reviewed);
  });

  it('picks up catalog changes after the check interval', async () => {
    const store = new GlossaryStore(repository, context.clock);
    const before = await store.current();

    await translateName(await addSpecialty('Mastologia'), 'Mastologia', 'Breast surgery');
    expect((await store.current()).version).toBe(before.version);
    context.clock.advance(10_000);

    await vi.waitFor(async () => expect(englishOf(await store.current(), 'Mastologia')).toEqual(['Breast surgery']));
  });

  it('retries the first load sooner than the check interval', async () => {
    const failing = new TranslationGlossaryRepository(context.db);
    const snapshot = vi.spyOn(failing, 'snapshot').mockRejectedValueOnce(new Error('database down'));
    const store = new GlossaryStore(failing, context.clock);

    expect(await store.current()).toBe(builtInGlossary);
    context.clock.advance(1_000);

    expect((await store.current()).version).not.toBe(builtInGlossary.version);
    expect(snapshot).toHaveBeenCalledTimes(2);
  });
});

describe('generated glossary in machine translations', () => {
  const translator: Translator = {
    version: 'generated-glossary-test-1',
    translate: (text, _from, to) => Promise.resolve(`[${to}] ${text}`),
    close: () => Promise.resolve(),
  };

  it('translates a reviewed catalog name the same way inside free text', async () => {
    const context = await buildUsersApp({ translation: new TranslationService(translator) });
    const admin = await createAdmin(context, 'admin.glossario@saudemais.test');
    const patient = await registerAndLogin(context.app);
    const call = (path: string, body: object) => request(context.app).post(path).set(as(admin)).send(body);

    await call('/api/admin/specialties', {
      name: 'Otorrinolaringologia',
      council: 'CRM',
      translations: { en: { name: 'Otorhinolaryngology' } },
    }).expect(201);
    await context.modules.glossary.store.reload();
    await call('/api/admin/announcements', {
      title: 'Mutirão de otorrinolaringologia',
      body: 'Atendimento no posto central durante a semana.',
      audienceRoles: ['patient'],
    }).expect(201);
    await context.modules.prefill.settled();

    const response = await request(context.app)
      .get('/api/announcements?role=patient')
      .set(as(patient))
      .set('Accept-Language', 'en')
      .expect(200);
    await context.modules.freeText.settled();
    await context.modules.prefill.settled();

    expect((response.body as { items: { title: string }[] }).items.map((item) => item.title)).toEqual([
      expect.stringMatching(/otorhinolaryngology/i),
    ]);
  }, 60_000);
});
