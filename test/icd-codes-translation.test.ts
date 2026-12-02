import { sql } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ensureIcdCatalog } from '@/modules/icd-codes/icd-codes.catalog.js';
import { TranslationService, type Translator } from '@/translation/index.js';
import { createDoctor, setupClinic, type Clinic } from './support/doctors.js';
import { as } from './support/users.js';

const NAME = 'Hipertensão essencial (primária)';

const engine = { calls: [] as string[], down: false };

const translator: Translator = {
  version: 'icd-test-1',
  translate: (text, _from, to) => {
    engine.calls.push(text);
    return Promise.resolve(engine.down ? null : `[${to}] ${text}`);
  },
  close: () => Promise.resolve(),
};

interface IcdPage {
  items: { code: string; name: string }[];
}

let context: Clinic;
let doctor: string;

const search = async (locale: string) =>
  (
    await request(context.app)
      .get('/api/icd-codes')
      .query({ search: 'I10' })
      .set(as(doctor))
      .set('Accept-Language', locale)
      .expect(200)
  ).body as IcdPage;

beforeAll(async () => {
  context = await setupClinic({ translation: new TranslationService(translator) });
  doctor = (await createDoctor(context, 'cid.traducao@email.com', 'Dra. Cid Traducao', '88802')).token;
  await ensureIcdCatalog(context.db, [{ code: 'I10', name: NAME }]);
}, 60_000);

beforeEach(() => {
  engine.calls = [];
  engine.down = false;
});

describe('ICD-10 names in the request language', () => {
  it('keeps the official Portuguese name for pt', async () => {
    const body = await search('pt-BR');

    expect(body.items[0]).toMatchObject({ code: 'I10', name: NAME });
    expect(engine.calls).toEqual([]);
  });

  it('returns a machine translation for en and caches it', async () => {
    const first = await search('en');
    const cached = await context.db.execute<{ locale: string; text: string; origin: string }>(
      sql`select locale, text, origin from content_translations where entity_type = 'icd_code'`,
    );

    expect(first.items[0]?.name).toBe(`[en] ${NAME}`);
    expect(cached.rows).toEqual([{ locale: 'en', text: `[en] ${NAME}`, origin: 'machine' }]);

    engine.calls = [];
    const second = await search('en');
    expect(second.items[0]?.name).toBe(`[en] ${NAME}`);
    expect(engine.calls).toEqual([]);
  });

  it('falls back to the official name when the translator is down', async () => {
    await context.db.execute(sql`delete from content_translations where entity_type = 'icd_code'`);
    engine.down = true;

    const body = await search('en');

    expect(body.items[0]?.name).toBe(NAME);
  });
});
