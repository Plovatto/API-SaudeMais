import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { DEFAULT_LOCALE, negotiateLocale } from '@/lib/locale.js';
import { localeOf, resolveLocale } from '@/middleware/locale.js';

describe('negotiateLocale', () => {
  it.each([
    ['no header', undefined, 'pt'],
    ['an empty header', '', 'pt'],
    ['Brazilian Portuguese', 'pt-BR', 'pt'],
    ['European Portuguese', 'pt-PT,pt;q=0.9', 'pt'],
    ['English', 'en-US,en;q=0.9', 'en'],
    ['an unsupported language first', 'es-ES,es;q=0.9,en;q=0.8', 'en'],
    ['a higher weight later in the list', 'pt;q=0.4,en;q=0.8', 'en'],
    ['equal weights in header order', 'en;q=0.5,pt;q=0.5', 'en'],
    ['only unsupported languages', 'es,fr;q=0.8', 'pt'],
    ['the wildcard', '*', 'pt'],
    ['a refused language', 'en;q=0,pt;q=0.1', 'pt'],
    ['upper case tags', 'EN-GB', 'en'],
    ['malformed weights', 'en;q=abc,pt;q=0.3', 'pt'],
    ['the wildcard covering languages not listed', 'en;q=0.5,*', 'pt'],
    ['a refused default', 'pt;q=0', 'en'],
    ['every language refused', 'pt;q=0,en;q=0', 'pt'],
  ])('resolves %s', (_case, header, locale) => {
    expect(negotiateLocale(header)).toBe(locale);
  });

  it('defaults to Portuguese', () => {
    expect(DEFAULT_LOCALE).toBe('pt');
  });

  it('reads only the first ranges of headers longer than any real browser sends', () => {
    expect(negotiateLocale(`${'xx;q=0.1,'.repeat(200)}en`)).toBe('pt');
  });
});

describe('resolveLocale', () => {
  const app = express();
  app.use(resolveLocale);
  app.get('/', (req, res) => {
    res.json({ locale: localeOf(req) });
  });

  it('exposes the negotiated locale and tells caches it varies by language', async () => {
    const response = await request(app).get('/').set('Accept-Language', 'en-US');

    expect(response.body).toEqual({ locale: 'en' });
    expect(response.headers['content-language']).toBe('en');
    expect(response.headers.vary).toContain('Accept-Language');
  });

  it('uses Brazilian Portuguese as the content language by default', async () => {
    const response = await request(app).get('/');

    expect(response.body).toEqual({ locale: 'pt' });
    expect(response.headers['content-language']).toBe('pt-BR');
  });

  it('falls back to the default outside a resolved request', () => {
    expect(localeOf({} as express.Request)).toBe('pt');
  });
});
