import { sql } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSourceLocaleBackfill } from '@/jobs/source-locales.js';
import { runWithLocale } from '@/lib/locale-context.js';
import { FreeTextTranslator, type FreeText } from '@/modules/content-translations/content-translations.free-text.js';
import { hashedField } from '@/modules/content-translations/content-translations.machine.js';
import { createImageSigner } from '@/modules/exam-results/exam-results.images.js';
import { localizeVersions } from '@/modules/exam-results/exam-results.texts.js';
import { TranslationService, type Translator } from '@/translation/index.js';
import { createFakeObjectStorage } from './support/fake-object-storage.js';
import { fixedClock } from './support/fixed-clock.js';
import { availability, createDoctor, setupClinic, type Availability, type Clinic, type Doctor } from './support/doctors.js';
import { as, createAdmin, createPatient, registration } from './support/users.js';

const MONDAY = '2026-11-23';
const TUESDAY = '2026-11-24';
const WEDNESDAY = '2026-11-25';

type Mode = 'bracket' | 'down' | 'broken';

const engine = { calls: [] as string[], mode: 'bracket' as Mode };

const translator: Translator = {
  version: 'free-text-test-1',
  translate: (text, _from, to) => {
    engine.calls.push(text);
    if (engine.mode === 'broken') return Promise.reject(new Error('engine crashed'));
    return Promise.resolve(engine.mode === 'down' ? null : `[${to}] ${text}`);
  },
  close: () => Promise.resolve(),
};

interface Booking {
  id: string;
  notes: string | null;
  cancellation: { reason: string | null } | null;
}

let context: Clinic;
let doctor: Doctor;
let doctorToken: string;
let admin: string;
let slots: string[] = [];
let patients = 0;

beforeAll(async () => {
  context = await setupClinic({ translation: new TranslationService(translator) });
  const created = await createDoctor(context, 'texto.livre@email.com', 'Dra. Helena Prado', '800777');
  doctor = created.doctor;
  doctorToken = created.token;
  admin = await createAdmin(context, 'admin.textos@email.com');
  for (const date of [MONDAY, TUESDAY]) {
    const response = await availability(context, context.patient, doctor.id, { from: date, to: date }).expect(200);
    slots.push(...((response.body as Availability).days[0]?.slots.map((slot) => slot.startsAt) ?? []));
  }
}, 60_000);

beforeEach(() => {
  engine.calls = [];
  engine.mode = 'bracket';
});

const nextSlot = () => {
  const [slot, ...rest] = slots;
  if (!slot) throw new Error('No free slot left');
  slots = rest;
  return slot;
};

const show = (token: string, id: string, locale: string) =>
  request(context.app).get(`/api/appointments/${id}`).set(as(token)).set('Accept-Language', locale).expect(200);

async function appointmentWith(notes: string, locale = 'pt-BR', token?: string) {
  patients += 1;
  const owner = token ?? (await createPatient(context, `texto.livre${patients}@email.com`));
  const response = await request(context.app)
    .post('/api/appointments')
    .set(as(owner))
    .set('Accept-Language', locale)
    .send({ doctorId: doctor.id, specialtyId: doctor.specialty.id, visitType: 'routine', startsAt: nextSlot(), notes })
    .expect(201);
  return { ...(response.body as Booking), token: owner };
}

async function storedLocale(id: string) {
  const rows = await context.db.execute<{ notes: string | null; cancel: string | null }>(
    sql`select notes_source_locale as notes, cancel_reason_source_locale as cancel from bookings where id = ${id}`,
  );
  return rows.rows[0];
}

async function machineRows(entityId: string) {
  const rows = await context.db.execute<{ field: string; locale: string; text: string; origin: string }>(
    sql`select field, locale, text, origin from content_translations where entity_id = ${entityId} order by field`,
  );
  return rows.rows;
}

const PT_NOTES = 'Prefiro ser atendido no período da manhã, por favor.';
const EN_NOTES = 'I would rather be seen in the morning because of my job.';

describe('appointment notes', () => {
  it('stores the detected language and translates on read only into the other language', async () => {
    const booked = await appointmentWith(PT_NOTES, 'en');

    expect(await storedLocale(booked.id)).toMatchObject({ notes: 'pt' });
    expect(booked.notes).toMatch(/^\[en\] /);
    const engineCalls = engine.calls.length;
    const inPortuguese = (await show(booked.token, booked.id, 'pt-BR')).body as Booking;
    expect(inPortuguese.notes).toBe(PT_NOTES);
    expect(engine.calls).toHaveLength(engineCalls);

    const inEnglish = (await show(booked.token, booked.id, 'en')).body as Booking;
    await context.modules.freeText.settled();
    await context.modules.prefill.settled();
    expect(inEnglish.notes).toBe(booked.notes);
    expect(inEnglish.notes).toMatch(/^\[en\] /);
    expect(engine.calls.length).toBeGreaterThan(0);
    expect(await machineRows(booked.id)).toEqual([
      { field: 'notes', locale: 'en', text: inEnglish.notes, origin: 'machine' },
    ]);
  });

  it('translates shouted notes in sentence case and shouts the translation back', async () => {
    const booked = await appointmentWith('EU VOU CHEGAR ATRASADO HOJE');

    expect(await storedLocale(booked.id)).toMatchObject({ notes: 'pt' });
    const inEnglish = (await show(booked.token, booked.id, 'en')).body as Booking;

    expect(inEnglish.notes).toBe('[EN] EU VOU CHEGAR ATRASADO HOJE');
    expect(engine.calls).toContain('Eu vou chegar atrasado hoje');
  });

  it('serves the cached translation without calling the engine again', async () => {
    const booked = await appointmentWith('Chego um pouco atrasado porque trabalho longe da clínica.');
    await show(booked.token, booked.id, 'en');
    await context.modules.freeText.settled();
    await context.modules.prefill.settled();
    await context.db.execute(
      sql`update content_translations set text = 'Cached text from the database.' where entity_id = ${booked.id}`,
    );
    engine.calls = [];

    const again = (await show(booked.token, booked.id, 'en')).body as Booking;

    expect(again.notes).toBe('Cached text from the database.');
    expect(engine.calls).toHaveLength(0);
  });

  it('translates english notes for a portuguese reader', async () => {
    const booked = await appointmentWith(EN_NOTES, 'pt-BR');

    expect(await storedLocale(booked.id)).toMatchObject({ notes: 'en' });
    expect(((await show(booked.token, booked.id, 'pt-BR')).body as Booking).notes).toMatch(/^\[pt\] /);
    expect(((await show(booked.token, booked.id, 'en')).body as Booking).notes).toBe(EN_NOTES);
  });

  it('never sends the names of the patient and the doctor to the engine', async () => {
    const notes = `A ${registration().fullName} quer conversar com a Dra. Helena Prado sobre a dor nas costas.`;
    const booked = await appointmentWith(notes);

    const shown = (await show(booked.token, booked.id, 'en')).body as Booking;

    expect(shown.notes).toContain(registration().fullName);
    expect(shown.notes).toContain('Helena Prado');
    expect(engine.calls.length).toBeGreaterThan(0);
    expect(engine.calls.join('\n')).not.toMatch(/Maria Silva|Helena Prado/);
  });

  it('answers with the original text when the engine is down or fails', async () => {
    const down = await appointmentWith('Tenho dificuldade para andar e preciso de uma cadeira de rodas.');
    const broken = await appointmentWith('Gostaria de receber o pedido de exames impresso na consulta.');

    engine.mode = 'down';
    expect(((await show(down.token, down.id, 'en')).body as Booking).notes).toBe(
      'Tenho dificuldade para andar e preciso de uma cadeira de rodas.',
    );
    engine.mode = 'broken';
    expect(((await show(broken.token, broken.id, 'en')).body as Booking).notes).toBe(
      'Gostaria de receber o pedido de exames impresso na consulta.',
    );
    await context.modules.freeText.settled();
    await context.modules.prefill.settled();
    expect(await machineRows(down.id)).toEqual([]);
    expect(await machineRows(broken.id)).toEqual([]);
  });

  it('translates the cancellation reason and the patient list', async () => {
    const booked = await appointmentWith('Quero revisar os exames de sangue que fiz no mês passado.');
    const detail = (await show(booked.token, booked.id, 'pt-BR')).body as Booking & { startsAt: string };
    await request(context.app)
      .post(`/api/appointments/${booked.id}/cancel`)
      .set(as(booked.token))
      .set('Accept-Language', 'pt-BR')
      .send({ startsAt: detail.startsAt, reason: '  I found an earlier appointment at another clinic.  ' })
      .expect(200);

    expect(await storedLocale(booked.id)).toMatchObject({ notes: 'pt', cancel: 'en' });
    const list = (
      await request(context.app)
        .get('/api/patient/bookings')
        .query({ scope: 'past', pageSize: 50 })
        .set(as(booked.token))
        .set('Accept-Language', 'en')
        .expect(200)
    ).body as { items: Booking[] };
    const item = list.items.find((entry) => entry.id === booked.id);
    expect(item?.notes).toMatch(/^\[en\] /);
    expect(item?.cancellation?.reason).toBe('I found an earlier appointment at another clinic.');
    const inPortuguese = (await show(booked.token, booked.id, 'pt-BR')).body as Booking;
    expect(inPortuguese.cancellation?.reason).toMatch(/^\[pt\] /);
  });

  it('drops machine translations when the source text changes', async () => {
    const booked = await appointmentWith('Sinto tontura quando fico muito tempo em pé.');
    await show(booked.token, booked.id, 'en');
    await context.modules.freeText.settled();
    await context.modules.prefill.settled();
    expect(await machineRows(booked.id)).toHaveLength(1);

    await context.db.execute(sql`update bookings set notes = 'Sinto tontura ao levantar.' where id = ${booked.id}`);

    expect(await machineRows(booked.id)).toEqual([]);
  });

  it('accepts only machine translations for free text', async () => {
    const booked = await appointmentWith('Tenho medo de agulha e fico nervoso no exame.');

    await expect(
      context.db.execute(sql`
        insert into content_translations (entity_type, entity_id, field, locale, text, origin, source_locale, source_hash)
        values ('booking', ${booked.id}, 'notes', 'en', 'Reviewed', 'human', 'pt', ${'0'.repeat(64)})`),
    ).rejects.toThrow();
  });
});

describe('doctor time off', () => {
  it('stores the language of the reason and translates it for the other language', async () => {
    const created = await request(context.app)
      .post('/api/doctor/time-off')
      .set(as(doctorToken))
      .set('Accept-Language', 'en')
      .send({ date: WEDNESDAY, reason: 'Congresso de cardiologia em Recife' })
      .expect(201);
    expect((created.body as { reason: string }).reason).toBe('Congresso de cardiologia em Recife');

    const rows = await context.db.execute<{ locale: string }>(
      sql`select source_locale as locale from doctor_time_off where date = ${WEDNESDAY}`,
    );
    expect(rows.rows[0]?.locale).toBe('pt');
    const inEnglish = (
      await request(context.app).get('/api/doctor/time-off').set(as(doctorToken)).set('Accept-Language', 'en').expect(200)
    ).body as { date: string; reason: string | null }[];
    expect(inEnglish.find((entry) => entry.date === WEDNESDAY)?.reason).toMatch(/^\[en\] /);
  });
});

describe('announcements feed', () => {
  const feed = async (locale: string) =>
    (
      (
        await request(context.app)
          .get('/api/announcements?role=patient')
          .set(as(context.patient))
          .set('Accept-Language', locale)
          .expect(200)
      ).body as { items: { id: string; title: string; body: string }[] }
    ).items;

  const announce = async (title: string, body: string) => {
    const response = await request(context.app)
      .post('/api/admin/announcements')
      .set(as(admin))
      .set('Accept-Language', 'pt-BR')
      .send({ title, body, audienceRoles: ['patient'] })
      .expect(201);
    await context.modules.prefill.settled();
    return response.body as { id: string };
  };

  it('uses the reviewed translation over the machine one', async () => {
    const created = await announce('Vacinação contra a gripe', 'A campanha de vacinação começa na próxima semana.');
    const machine = (await feed('en')).find((item) => item.id === created.id);
    expect(machine?.title).toMatch(/^\[en\] /);
    await context.modules.freeText.settled();
    await context.modules.prefill.settled();

    await request(context.app)
      .patch(`/api/admin/announcements/${created.id}`)
      .set(as(admin))
      .set('Accept-Language', 'pt-BR')
      .send({ translations: { en: { title: 'Flu vaccination' } } })
      .expect(200);

    const reviewed = (await feed('en')).find((item) => item.id === created.id);
    expect(reviewed?.title).toBe('Flu vaccination');
    expect(reviewed?.body).toMatch(/^\[en\] /);
  });

  it('translates again after the original changes', async () => {
    const created = await announce('Horário especial', 'A recepção abre mais tarde na segunda-feira.');
    await feed('en');
    await context.modules.freeText.settled();
    await context.modules.prefill.settled();
    engine.calls = [];

    await request(context.app)
      .patch(`/api/admin/announcements/${created.id}`)
      .set(as(admin))
      .set('Accept-Language', 'pt-BR')
      .send({ body: 'A recepção fecha mais cedo na sexta-feira.' })
      .expect(200);
    const updated = (await feed('en')).find((item) => item.id === created.id);

    expect(updated?.body).toMatch(/^\[en\] .*fecha mais cedo na sexta-feira\.$/);
    expect(engine.calls.join(' ')).toContain('fecha mais cedo na sexta-feira.');
    expect(engine.calls.join(' ')).not.toContain('abre mais tarde');
  });
});

describe('lab result items', () => {
  const fakeFreeText = {
    translate: (texts: readonly FreeText[]) => Promise.resolve(texts.map((item) => item.text && `[en] ${item.text}`)),
  } as unknown as FreeTextTranslator;

  it('labels known analytes from the dictionary and machine-translates the others', async () => {
    const [version] = await runWithLocale('en', () =>
      localizeVersions(fakeFreeText, [
        {
          resultId: '0190a5d2-6b7e-7c3a-9f1e-2d4c6b8a0e13',
          version: {
            version: 1,
            status: 'final',
            issuedAt: '2026-11-20T11:30:00.000Z',
            receivedAt: '2026-11-20T11:31:00.000Z',
            report: null,
            images: [],
            items: [
              { name: 'Hemoglobina', value: 13.8, unit: 'g/dL', referenceRange: '12,0 a 16,0', flag: 'normal', range: { low: 12, high: 16 } },
              { name: 'Pesquisa de sangue oculto', value: 'Negativo', unit: null, referenceRange: 'Negativo', flag: 'normal', range: null },
            ],
          },
        },
      ], createImageSigner(undefined)),
    );

    expect(version?.items).toEqual([
      expect.objectContaining({
        name: 'Hemoglobin',
        value: 13.8,
        unit: 'g/dL',
        referenceRange: '12.0 to 16.0',
        range: { low: 12, high: 16 },
        about: expect.stringMatching(/carries oxygen/) as unknown,
      }),
      expect.objectContaining({
        name: '[en] Pesquisa de sangue oculto',
        value: '[en] Negativo',
        referenceRange: '[en] Negativo',
        about: null,
      }),
    ]);
  });

  it('translates the report and the image captions in the same batch as the items', async () => {
    const batches: FreeText[][] = [];
    const recording = {
      translate: (texts: readonly FreeText[]) => {
        batches.push([...texts]);
        return Promise.resolve(texts.map((item) => item.text && `[en] ${item.text}`));
      },
    } as unknown as FreeTextTranslator;
    const storage = createFakeObjectStorage();
    const report = 'Fígado de tamanho normal.\n\nImpressão: exame sem alterações.';

    const [version] = await runWithLocale('en', () =>
      localizeVersions(
        recording,
        [
          {
            resultId: '0190a5d2-6b7e-7c3a-9f1e-2d4c6b8a0e13',
            version: {
              version: 1,
              status: 'final',
              issuedAt: '2026-11-20T11:30:00.000Z',
              receivedAt: '2026-11-20T11:31:00.000Z',
              report,
              images: [
                {
                  objectKey: 'results/figado.png',
                  contentType: 'image/png',
                  sizeBytes: 1200,
                  sha256: 'a'.repeat(64),
                  description: 'Corte longitudinal do fígado',
                },
              ],
              items: null,
            },
          },
        ],
        createImageSigner(storage),
      ),
    );

    expect(version?.report).toBe(`[en] ${report}`);
    expect(version?.images).toEqual([expect.objectContaining({ description: '[en] Corte longitudinal do fígado' })]);
    expect(batches).toHaveLength(1);
    expect(batches[0]?.map((item) => item.field)).toEqual([
      hashedField('report', report),
      hashedField('image', 'Corte longitudinal do fígado'),
    ]);
  });

  describe('scope and locale', () => {
    const calls: { fields: string[]; locale: string | undefined }[] = [];
    const recording = {
      translate: (texts: readonly FreeText[], locale?: string) => {
        calls.push({ fields: texts.map((item) => item.field), locale });
        return Promise.resolve(texts.map((item) => item.text && `[${locale}] ${item.text}`));
      },
    } as unknown as FreeTextTranslator;
    const report = 'Fígado de tamanho normal.';
    const caption = 'Corte longitudinal do fígado';
    const name = 'Pesquisa de sangue oculto';
    const owned = [
      {
        resultId: '0190a5d2-6b7e-7c3a-9f1e-2d4c6b8a0e13',
        version: {
          version: 1,
          status: 'final' as const,
          issuedAt: '2026-11-20T11:30:00.000Z',
          receivedAt: '2026-11-20T11:31:00.000Z',
          report,
          images: [{ objectKey: 'results/figado.png', contentType: 'image/png' as const, sizeBytes: 1200, sha256: 'a'.repeat(64), description: caption }],
          items: [{ name, value: 'Negativo', unit: null, referenceRange: 'Negativo', flag: 'normal' as const, range: null }],
        },
      },
    ];

    beforeEach(() => {
      calls.length = 0;
    });

    it('asks only the item names and skips the image signing when listing summaries', async () => {
      const sign = vi.fn(createImageSigner(createFakeObjectStorage()));

      const [version] = await runWithLocale('en', () => localizeVersions(recording, owned, sign, { namesOnly: true }));

      expect(calls).toEqual([{ fields: [hashedField('item', name)], locale: 'en' }]);
      expect(sign).not.toHaveBeenCalled();
      expect(version?.items).toEqual([expect.objectContaining({ name: `[en] ${name}`, value: 'Negativo' })]);
      expect(version?.report).toBe(report);
    });

    it('does not ask for image captions when no image can be signed', async () => {
      await runWithLocale('en', () => localizeVersions(recording, owned, createImageSigner(undefined)));

      expect(calls[0]?.fields).toEqual([
        hashedField('report', report),
        hashedField('item', name),
        hashedField('value', 'Negativo'),
        hashedField('range', 'Negativo'),
      ]);
    });

    it('localizes into the requested locale instead of the ambient one', async () => {
      const [version] = await runWithLocale('pt', () =>
        localizeVersions(recording, owned, createImageSigner(undefined), { locale: 'en' }),
      );

      expect(calls[0]?.locale).toBe('en');
      expect(version?.report).toBe(`[en] ${report}`);
    });
  });
});

describe('source locale backfill', () => {
  it('fills legacy rows once and is idempotent', async () => {
    const booked = await appointmentWith('Moro longe e venho de ônibus, posso me atrasar alguns minutos.');
    await context.db.execute(sql`update bookings set notes_source_locale = null where id = ${booked.id}`);
    await context.db.execute(sql`update doctor_time_off set source_locale = null where reason is not null`);
    const backfill = createSourceLocaleBackfill(context.db);

    const first = await backfill.run();
    const second = await backfill.run();

    expect(first.bookingNotes).toBeGreaterThanOrEqual(1);
    expect(first.timeOffReasons).toBeGreaterThanOrEqual(1);
    expect(second).toEqual({ bookingNotes: 0, cancelReasons: 0, timeOffReasons: 0 });
    expect(await storedLocale(booked.id)).toMatchObject({ notes: 'pt' });
  });
});

describe('free text translator', () => {
  const resultId = '0190a5d2-6b7e-7c3a-9f1e-2d4c6b8a0e13';
  const item = (text: string): FreeText => ({ entity: 'exam_result', id: resultId, field: `item:${text}`, text, sourceLocale: null });

  it('stops waiting for a text that missed the deadline until the engine is free again', async () => {
    const calls: string[] = [];
    const stuck: Translator = {
      version: 'stuck-1',
      translate: (text) => {
        calls.push(text);
        return new Promise(() => undefined);
      },
      close: () => Promise.resolve(),
    };
    const freeText = new FreeTextTranslator(context.db, new TranslationService(stuck), fixedClock(new Date()), {
      deadlineMs: 20,
    });
    const text = 'Pesquisa de anticorpos irregulares no soro';

    expect(await freeText.translate([item(text)], 'en')).toEqual([text]);
    expect(await freeText.translate([item(text)], 'en')).toEqual([text]);
    expect(calls).toHaveLength(1);
  });

  it('detects lab items locally and skips the engine when they are already in the request language', async () => {
    const text = 'Pesquisa de sangue oculto nas fezes';

    expect(await context.modules.freeText.translate([item(text)], 'pt')).toEqual([text]);
    expect(engine.calls).toEqual([]);
    const [english] = await context.modules.freeText.translate([item(text)], 'en');
    expect(english).toMatch(/^\[en\] /);
  });
});

describe('machine text length', () => {
  it('stores longer machine translations than reviewed ones', async () => {
    const created = await appointmentWith('Preciso de atestado para o trabalho depois da consulta.');
    const announcement = (
      await request(context.app)
        .post('/api/admin/announcements')
        .set(as(admin))
        .send({ title: 'Aviso curto', body: 'Texto do aviso.', audienceRoles: ['patient'] })
        .expect(201)
    ).body as { id: string };
    await context.modules.prefill.settled();
    await context.db.execute(sql`delete from content_translations where entity_id = ${announcement.id}`);
    const insert = (entity: string, entityId: string, field: string, origin: string, length: number) =>
      context.db.execute(sql`
        insert into content_translations (entity_type, entity_id, field, locale, text, origin, source_locale, source_hash)
        values (${entity}, ${entityId}, ${field}, 'en', ${'a'.repeat(length)}, ${origin}, 'pt', ${'0'.repeat(64)})`);

    await expect(insert('announcement', announcement.id, 'title', 'human', 81)).rejects.toThrow();
    await insert('announcement', announcement.id, 'title', 'machine', 1500);
    await insert('booking', created.id, 'notes', 'machine', 2000);
    await expect(insert('booking', created.id, 'cancel_reason', 'machine', 2001)).rejects.toThrow();
  });
});
