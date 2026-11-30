import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadIcd10Catalog, readIcd10Catalog } from '@/modules/icd-codes/icd-codes.catalog.js';
import { codeOf } from '@/modules/icd-codes/icd-codes.repository.js';
import { createDoctor, setupClinic, type Clinic } from './support/doctors.js';
import { as, createAdmin } from './support/users.js';

interface IcdPage {
  items: { code: string; name: string; system: string; version: string }[];
  total: number;
  pageSize: number;
}

let context: Clinic;
let doctor: string;

const search = (token: string, query: Record<string, string | number>) =>
  request(context.app).get('/api/icd-codes').query(query).set(as(token));

beforeAll(async () => {
  context = await setupClinic();
  doctor = (await createDoctor(context, 'cid.medica@email.com', 'Dra. Cid Busca', '88801')).token;
}, 60_000);

describe('ICD-10 catalog', () => {
  it('ships the DATASUS categories and subcategories with dotted codes', async () => {
    const entries = await readIcd10Catalog();

    expect(entries.length).toBeGreaterThan(14_000);
    expect(entries).toContainEqual({ code: 'I10', name: 'Hipertensão essencial (primária)' });
    expect(entries).toContainEqual(expect.objectContaining({ code: 'A00.0' }));
    expect(new Set(entries.map((entry) => entry.code)).size).toBe(entries.length);
  });

  it('loads once and skips when the version is complete', async () => {
    const entries = await readIcd10Catalog();

    expect(await loadIcd10Catalog(context.db)).toBe(entries.length);
    expect(await loadIcd10Catalog(context.db)).toBe(0);
  }, 60_000);
});

describe('GET /api/icd-codes', () => {
  it('puts the exact code first, then codes with the prefix', async () => {
    const body = (await search(doctor, { search: 'i10' }).expect(200)).body as IcdPage;

    expect(body.items[0]).toMatchObject({ code: 'I10', system: 'ICD-10', version: 'DATASUS-2008' });
    expect(body.pageSize).toBe(20);
  });

  it('reads codes typed without the dot', async () => {
    const body = (await search(doctor, { search: 'E119' }).expect(200)).body as IcdPage;
    expect(body.items[0]?.code).toBe('E11.9');
    expect(codeOf(' a00 ')).toBe('A00');
  });

  it('matches names without accents or case and paginates', async () => {
    const first = (await search(doctor, { search: 'HIPERTENSAO', pageSize: 5 }).expect(200)).body as IcdPage;
    const second = (await search(doctor, { search: 'HIPERTENSAO', pageSize: 5, page: 2 }).expect(200)).body as IcdPage;

    expect(first.items).toHaveLength(5);
    expect(first.items.every((item) => /hipertens/i.test(item.name))).toBe(true);
    expect(first.total).toBe(second.total);
    expect(second.items[0]?.code).not.toBe(first.items[0]?.code);
  });

  it('treats like wildcards as text', async () => {
    const body = (await search(doctor, { search: '%' }).expect(200)).body as IcdPage;
    expect(body.total).toBeGreaterThan(0);
    expect(body.items.every((item) => item.name.includes('%'))).toBe(true);
  });

  it('validates the query and the role', async () => {
    await search(doctor, { search: '' }).expect(400);
    await search(doctor, { search: 'a'.repeat(81) }).expect(400);
    await search(doctor, { search: 'dor', pageSize: 21 }).expect(400);
    await search(context.patient, { search: 'dor' }).expect(403);
    await search(await createAdmin(context, 'cid.admin@email.com'), { search: 'dor' }).expect(403);
    await request(context.app).get('/api/icd-codes').query({ search: 'dor' }).expect(401);
  });
});
