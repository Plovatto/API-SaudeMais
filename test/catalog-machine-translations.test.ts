import { sql } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { examTypes, specialties } from '@/database/schema/catalog.js';
import { MachinePrefill, type PrefillOptions } from '@/modules/content-translations/content-translations.prefill.js';
import { builtInGlossarySource, noneTranslator, TranslationService, type Translator } from '@/translation/index.js';
import { createDoctor, setupClinic, type Clinic, type DoctorPage } from './support/doctors.js';
import { as, createAdmin } from './support/users.js';

const engine = { calls: 0 };

const translator: Translator = {
  version: 'catalog-machine-1',
  translate: (text, _from, to) => {
    engine.calls += 1;
    return Promise.resolve(`[${to}] ${text}`);
  },
  close: () => Promise.resolve(),
};

interface Item {
  id: string;
  name: string;
  preparationNotes?: string | null;
  translations?: Record<string, Record<string, string>>;
  staleTranslations?: unknown[];
}

let context: Clinic;
let admin: string;

beforeAll(async () => {
  context = await setupClinic({ translation: new TranslationService(translator) });
  admin = await createAdmin(context, 'admin.maquina@email.com');
}, 60_000);

beforeEach(() => {
  engine.calls = 0;
});

const send = (method: 'get' | 'post' | 'patch', path: string, locale: string, body?: object) => {
  const pending = request(context.app)[method](path).set(as(admin)).set('Accept-Language', locale);
  return body ? pending.send(body) : pending;
};

const listed = async (path: string, id: string, locale = 'en') =>
  ((await send('get', path, locale).expect(200)).body as Item[]).find((item) => item.id === id);

const adminItem = async (path: string, name: string, locale = 'en') =>
  ((await send('get', `${path}?search=${encodeURIComponent(name)}`, locale).expect(200)).body as { items: Item[] })
    .items[0];

const doctorsInEnglish = async (query: Record<string, string> = {}) =>
  (
    await request(context.app)
      .get('/api/doctors')
      .query(query)
      .set(as(context.patient))
      .set('Accept-Language', 'en')
      .expect(200)
  ).body as DoctorPage;

const rows = async (id: string) =>
  (
    await context.db.execute<{ field: string; locale: string; origin: string; text: string }>(
      sql`select field, locale, origin, text from content_translations where entity_id = ${id} order by field, locale`,
    )
  ).rows;

async function createSpecialty(name: string) {
  const created = (await send('post', '/api/admin/specialties', 'pt-BR', { name, council: 'CRM' }).expect(201)).body as Item;
  await context.modules.prefill.settled();
  return created;
}

describe('machine translations of the catalog', () => {
  it('translates a new item after it is saved and shows it, without listing it as a reviewed translation', async () => {
    const created = (
      await send('post', '/api/admin/exam-types', 'pt-BR', {
        code: 'exame_maquina',
        name: 'Exame de vista',
        kind: 'lab',
        durationMin: 10,
        preparationNotes: 'Trazer os óculos.',
      }).expect(201)
    ).body as Item;
    await context.modules.prefill.settled();

    expect(await rows(created.id)).toEqual([
      { field: 'name', locale: 'en', origin: 'machine', text: '[en] Exame de vista' },
      { field: 'preparation_notes', locale: 'en', origin: 'machine', text: '[en] Trazer os óculos.' },
    ]);
    expect(await listed('/api/exam-types', created.id)).toMatchObject({
      name: '[en] Exame de vista',
      preparationNotes: '[en] Trazer os óculos.',
    });
    expect(await listed('/api/exam-types', created.id, 'pt-BR')).toMatchObject({ name: 'Exame de vista' });
    expect(await adminItem('/api/admin/exam-types', 'Exame de vista')).toMatchObject({
      name: '[en] Exame de vista',
      translations: { pt: { name: 'Exame de vista', preparationNotes: 'Trazer os óculos.' } },
      staleTranslations: [],
    });
  });

  it('shows machine names in joins such as the doctors list', async () => {
    const specialty = await createSpecialty('Medicina Esportiva');
    const { doctor } = await createDoctor(context, 'esporte.maquina@email.com', 'Dr. Paulo Esporte', '880001');
    await context.db.execute(sql`
      with listed as (update doctor_specialties set specialty_id = ${specialty.id} where doctor_id = ${doctor.id})
      update doctor_profiles set specialty_id = ${specialty.id} where user_id = ${doctor.id}
    `);

    const page = await doctorsInEnglish({ search: 'Paulo Esporte' });

    expect(page.items[0]?.specialty.name).toBe('[en] Medicina Esportiva');
  });

  it('lets a reviewed translation win over the machine one and keeps it', async () => {
    const created = await createSpecialty('Medicina do Trabalho');

    await send('patch', `/api/admin/specialties/${created.id}`, 'pt-BR', {
      translations: { en: { name: 'Occupational Medicine' } },
    }).expect(200);
    await context.modules.prefill.settled();
    await context.modules.prefill.run();

    expect(await rows(created.id)).toEqual([
      { field: 'name', locale: 'en', origin: 'human', text: 'Occupational Medicine' },
    ]);
    expect((await listed('/api/specialties', created.id))?.name).toBe('Occupational Medicine');
  });

  it('ignores a machine translation of an older original until it is translated again', async () => {
    const created = await createSpecialty('Medicina Nuclear');
    await context.db.execute(sql`update specialties set name = 'Medicina Nuclear Avançada' where id = ${created.id}`);

    expect((await listed('/api/specialties', created.id))?.name).toBe('Medicina Nuclear Avançada');

    await context.modules.prefill.run();

    expect((await listed('/api/specialties', created.id))?.name).toBe('[en] Medicina Nuclear Avançada');
  });

  it('translates a renamed item again after the update', async () => {
    const created = await createSpecialty('Infectologia Geral');

    await send('patch', `/api/admin/specialties/${created.id}`, 'pt-BR', { name: 'Infectologia' }).expect(200);
    await context.modules.prefill.settled();

    expect(await rows(created.id)).toEqual([
      { field: 'name', locale: 'en', origin: 'machine', text: '[en] Infectologia' },
    ]);
  });

  it('backfills the items without translation once, and does nothing on the next run', async () => {
    await context.db.execute(sql`delete from content_translations where entity_type in ('specialty', 'unit', 'exam_type')`);

    const first = await context.modules.prefill.run();
    const calls = engine.calls;
    const second = await context.modules.prefill.run();

    expect(first.specialty + first.unit + first.exam_type).toBeGreaterThan(0);
    expect(second).toEqual({ specialty: 0, unit: 0, exam_type: 0, announcement: 0 });
    expect(engine.calls).toBe(calls);
    const page = await doctorsInEnglish();
    expect(page.items.every(({ specialty }) => specialty.name.startsWith('[en] '))).toBe(true);
  });

  it('translates announcements after they are saved', async () => {
    const created = (
      await send('post', '/api/admin/announcements', 'pt-BR', {
        title: 'Clínica fechada',
        body: 'Não abriremos no feriado.',
        audienceRoles: ['patient'],
      }).expect(201)
    ).body as Item;
    await context.modules.prefill.settled();

    expect(await rows(created.id)).toEqual([
      { field: 'body', locale: 'en', origin: 'machine', text: '[en] Não abriremos no feriado.' },
      { field: 'title', locale: 'en', origin: 'machine', text: '[en] Clinic fechada' },
    ]);
    const page = (await send('get', '/api/admin/announcements', 'en').expect(200)).body as {
      items: (Item & { title: string })[];
    };
    expect(page.items.find(({ id }) => id === created.id)).toMatchObject({
      title: '[en] Clinic fechada',
      translations: { pt: { title: 'Clínica fechada', body: 'Não abriremos no feriado.' } },
    });
  });
});

function standalone(translate: Translator['translate'], options: PrefillOptions = {}) {
  const service = new TranslationService({ version: 'standalone-1', translate, close: () => Promise.resolve() });
  return { service, prefill: new MachinePrefill(context.db, service, builtInGlossarySource, options) };
}

const insertSpecialty = async (name: string) => {
  const [row] = await context.db
    .insert(specialties)
    .values({ name, council: 'CRM', sourceLocale: 'pt' })
    .returning({ id: specialties.id });
  if (!row) throw new Error('Specialty was not created');
  return row.id;
};

const bracket: Translator['translate'] = (text, _from, to) => Promise.resolve(`[${to}] ${text}`);

describe('machine translation prefill', () => {
  it('remembers texts that need no translation, so later runs do not look at them again', async () => {
    const id = await insertSpecialty('Sleep Medicine Program');
    const { service, prefill } = standalone(bracket);
    const translate = vi.spyOn(service, 'translate');

    expect(await prefill.fill('specialty', [id])).toBe(0);
    expect(await rows(id)).toEqual([
      { field: 'name', locale: 'en', origin: 'machine', text: 'Sleep Medicine Program' },
    ]);
    expect((await listed('/api/specialties', id))?.name).toBe('Sleep Medicine Program');
    translate.mockClear();

    expect(await prefill.fill('specialty', [id])).toBe(0);
    expect(translate).not.toHaveBeenCalled();
  });

  it('does not remember a text the engine could not translate', async () => {
    const id = await insertSpecialty('Medicina Hiperbárica');
    const { prefill } = standalone(() => Promise.resolve(null));

    expect(await prefill.fill('specialty', [id])).toBe(0);
    expect(await rows(id)).toEqual([]);
  });

  it('keeps translating the other fields when one fails', async () => {
    const [exam] = await context.db
      .insert(examTypes)
      .values({
        code: 'exame_falha',
        name: 'Exame com falha',
        kind: 'lab',
        durationMin: 10,
        preparationNotes: 'Trazer documento.',
        sourceLocale: 'pt',
      })
      .returning({ id: examTypes.id });
    const { prefill } = standalone((text, from, to) =>
      text.includes('falha') ? Promise.reject(new Error('engine crashed')) : bracket(text, from, to),
    );

    expect(await prefill.fill('exam_type', [exam?.id ?? ''])).toBe(1);
    expect(await rows(exam?.id ?? '')).toEqual([
      { field: 'preparation_notes', locale: 'en', origin: 'machine', text: '[en] Trazer documento.' },
    ]);
  });

  it('does no work while automatic translation is off', async () => {
    const id = await insertSpecialty('Medicina Intensiva');
    const prefill = new MachinePrefill(context.db, new TranslationService(noneTranslator), builtInGlossarySource);

    prefill.schedule('specialty', id);
    await prefill.settled();

    expect(await rows(id)).toEqual([]);
  });

  it('stops between fields and ignores new work once stopped', async () => {
    const id = await insertSpecialty('Medicina Tropical');
    const { prefill } = standalone(bracket);

    prefill.stop();
    prefill.schedule('specialty', id);
    await prefill.settled();

    expect(await prefill.fill('specialty', [id])).toBe(0);
    expect(await rows(id)).toEqual([]);
  });

  it('catches up with one full run when the queue is full', async () => {
    const first = await insertSpecialty('Medicina Legal');
    const second = await insertSpecialty('Medicina Preventiva');
    let release = () => undefined as void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const gated: Translator['translate'] = async (text, from, to) => {
      await gate;
      return bracket(text, from, to);
    };
    const { prefill } = standalone(gated, { maxWaiting: 0, catchUpMs: 0 });

    prefill.schedule('specialty', first);
    prefill.schedule('specialty', second);
    release();
    await prefill.settled();

    expect(await rows(first)).toEqual([{ field: 'name', locale: 'en', origin: 'machine', text: '[en] Medicina Legal' }]);
    expect(await rows(second)).toEqual([
      { field: 'name', locale: 'en', origin: 'machine', text: '[en] Medicina Preventiva' },
    ]);
  });
});
