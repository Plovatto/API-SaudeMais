import { describe, expect, it } from 'vitest';
import { parseEnv } from '@/config/env.js';

function captureError(run: () => unknown): Error {
  try {
    run();
  } catch (error) {
    if (error instanceof Error) return error;
    throw new Error('Thrown value is not an Error', { cause: error });
  }
  throw new Error('Expected the function to throw');
}

const DB = 'postgres://user:pass@localhost:5432/saudemais';
const dev = { NODE_ENV: 'development', DATABASE_URL: DB };

describe('parseEnv', () => {
  it('runs the maintenance scheduler by default only in production', () => {
    expect(parseEnv({ ...dev, MAINTENANCE_SCHEDULER: 'true' }).MAINTENANCE_SCHEDULER).toBe(true);
    expect(() => parseEnv({ ...dev, MAINTENANCE_SCHEDULER: 'yes' })).toThrow(/MAINTENANCE_SCHEDULER/);
    expect(parseEnv({ ...dev, EXAMPLE_ACCOUNT_RESET: 'true' }).EXAMPLE_ACCOUNT_RESET).toBe(true);
    expect(parseEnv(dev).EXAMPLE_ACCOUNT_RESET).toBe(false);
  });

  it('applies defaults for local development', () => {
    expect(parseEnv(dev)).toEqual({
      NODE_ENV: 'development',
      PORT: 3001,
      LOG_LEVEL: 'info',
      TRUST_PROXY_HOPS: 0,
      CORS_ORIGIN: 'http://localhost:5173',
      DATABASE_URL: DB,
      SESSION_TTL_HOURS: 12,
      SESSION_REMEMBER_DAYS: 7,
      APP_PUBLIC_URL: 'http://localhost:5173',
      MAINTENANCE_SCHEDULER: false,
      EXAMPLE_ACCOUNT_RESET: false,
      MAIL_DRIVER: 'console',
      SMTP_HOST: 'smtp.gmail.com',
      SMTP_PORT: 465,
      TRANSLATION_PROVIDER: 'auto',
      TRANSLATION_MODELS_DIR: 'translation-models',
      TRANSLATION_IDLE_UNLOAD_MINUTES: 15,
      SIGNATURE_CA_PUBLIC_KEYS: [],
      ASSISTANT_ENABLED: false,
      OBJECT_STORAGE_REGION: 'auto',
    });
  });

  it('keeps the assistant off by default and needs the Gemini key only when it is on', () => {
    expect(parseEnv({ ...dev, GEMINI_API_KEY: 'chave' })).toMatchObject({ ASSISTANT_ENABLED: false, GEMINI_API_KEY: 'chave' });
    expect(parseEnv({ ...dev, ASSISTANT_ENABLED: 'true', GEMINI_API_KEY: 'chave' }).ASSISTANT_ENABLED).toBe(true);
    expect(() => parseEnv({ ...dev, ASSISTANT_ENABLED: 'true' })).toThrow(/GEMINI_API_KEY: Required when ASSISTANT_ENABLED is true/);
    expect(() => parseEnv({ ...dev, ASSISTANT_ENABLED: 'yes' })).toThrow(/ASSISTANT_ENABLED/);
  });

  it('configures image storage only with the bucket and both keys together', () => {
    const storage = {
      OBJECT_STORAGE_BUCKET: 'exam-images',
      OBJECT_STORAGE_ACCESS_KEY_ID: 'id',
      OBJECT_STORAGE_SECRET_ACCESS_KEY: 'secret',
    };
    expect(parseEnv({ ...dev, ...storage, OBJECT_STORAGE_ENDPOINT: 'https://files.example.com' })).toMatchObject({
      ...storage,
      OBJECT_STORAGE_REGION: 'auto',
      OBJECT_STORAGE_ENDPOINT: 'https://files.example.com',
    });
    expect(parseEnv(dev).OBJECT_STORAGE_BUCKET).toBeUndefined();
    expect(() => parseEnv({ ...dev, OBJECT_STORAGE_BUCKET: 'exam-images' })).toThrow(
      /OBJECT_STORAGE_ACCESS_KEY_ID: Required when image storage is configured[\s\S]*OBJECT_STORAGE_SECRET_ACCESS_KEY/,
    );
    expect(() => parseEnv({ ...dev, ...storage, OBJECT_STORAGE_ENDPOINT: 'ftp://files' })).toThrow(/OBJECT_STORAGE_ENDPOINT/);
  });

  it('configures web push only with both VAPID keys and a mailto: or https: subject', () => {
    const push = { VAPID_PUBLIC_KEY: 'public', VAPID_PRIVATE_KEY: 'private', VAPID_SUBJECT: 'mailto:ops@saudemais.test' };
    expect(parseEnv({ ...dev, ...push })).toMatchObject(push);
    expect(parseEnv({ ...dev, ...push, VAPID_SUBJECT: 'https://saudemais.test/contact' }).VAPID_SUBJECT).toBe(
      'https://saudemais.test/contact',
    );
    expect(parseEnv(dev).VAPID_PUBLIC_KEY).toBeUndefined();
    expect(() => parseEnv({ ...dev, VAPID_PUBLIC_KEY: 'public' })).toThrow(
      /VAPID_PRIVATE_KEY: Required when web push is configured[\s\S]*VAPID_SUBJECT/,
    );
    expect(() => parseEnv({ ...dev, ...push, VAPID_SUBJECT: 'http://saudemais.test' })).toThrow(/VAPID_SUBJECT/);
    expect(() => parseEnv({ ...dev, ...push, VAPID_SUBJECT: 'ops@saudemais.test' })).toThrow(/VAPID_SUBJECT/);
  });

  it('pins up to five Ed25519 CA keys for signatures', () => {
    const first = 'MCowBQYDK2VwAyEAhLKUpINhCT58XJBHtlZ4URrTXtu0TI6yA9phrZUhQdc=';
    const second = 'MCowBQYDK2VwAyEAgQzs3aMLwPAYUdCPRQl7JAXEbEWJGeZ1Zu14JDOKvrw=';
    expect(parseEnv({ ...dev, SIGNATURE_CA_PUBLIC_KEYS: `${first}, ${second}` }).SIGNATURE_CA_PUBLIC_KEYS).toEqual([first, second]);
    expect(() => parseEnv({ ...dev, SIGNATURE_CA_PUBLIC_KEYS: 'abc' })).toThrow(/SIGNATURE_CA_PUBLIC_KEYS: Use base64 Ed25519/);
    expect(() => parseEnv({ ...dev, SIGNATURE_CA_PUBLIC_KEYS: Array(6).fill(first).join(',') })).toThrow(/at most 5/);
  });

  it('configures the translation provider, models folder and idle unload', () => {
    const parsed = parseEnv({
      ...dev,
      TRANSLATION_PROVIDER: 'bergamot',
      TRANSLATION_MODELS_DIR: '/app/translation-models',
      TRANSLATION_IDLE_UNLOAD_MINUTES: '30',
    });
    expect(parsed.TRANSLATION_PROVIDER).toBe('bergamot');
    expect(parsed.TRANSLATION_MODELS_DIR).toBe('/app/translation-models');
    expect(parsed.TRANSLATION_IDLE_UNLOAD_MINUTES).toBe(30);
    expect(() => parseEnv({ ...dev, TRANSLATION_PROVIDER: 'google' })).toThrow(/TRANSLATION_PROVIDER/);
    expect(() => parseEnv({ ...dev, TRANSLATION_IDLE_UNLOAD_MINUTES: '0' })).toThrow(/TRANSLATION_IDLE_UNLOAD_MINUTES/);
  });

  it('requires TRUST_PROXY_HOPS in production, so rate limits never see only the proxy address', () => {
    const error = captureError(() =>
      parseEnv({ NODE_ENV: 'production', CORS_ORIGIN: 'https://plovatto.github.io', DATABASE_URL: DB }),
    );

    expect(error.message).toContain('TRUST_PROXY_HOPS: Required in production');
  });

  it('requires ADMIN_EMAIL and ADMIN_PASSWORD together', () => {
    expect(captureError(() => parseEnv({ ...dev, ADMIN_EMAIL: 'admin@saudemais.test' })).message).toContain(
      'ADMIN_EMAIL and ADMIN_PASSWORD: Set both or neither',
    );
  });

  it('defaults to production, which requires CORS_ORIGIN', () => {
    expect(captureError(() => parseEnv({ DATABASE_URL: DB })).message).toContain('CORS_ORIGIN: Required in production');
  });

  it('accepts a complete production configuration', () => {
    const env = parseEnv({
      NODE_ENV: 'production',
      PORT: '8080',
      TRUST_PROXY_HOPS: '1',
      CORS_ORIGIN: 'https://plovatto.github.io',
      DATABASE_URL: DB,
      APP_PUBLIC_URL: 'https://plovatto.github.io/SaudeMais/',
      MAIL_DRIVER: 'smtp',
      SMTP_USER: 'saudemais.app@gmail.com',
      SMTP_PASS: 'app-password',
      MAIL_FROM: 'Saúde+ <saudemais.app@gmail.com>',
    });

    expect(env).toEqual({
      NODE_ENV: 'production',
      PORT: 8080,
      LOG_LEVEL: 'info',
      TRUST_PROXY_HOPS: 1,
      CORS_ORIGIN: 'https://plovatto.github.io',
      DATABASE_URL: DB,
      SESSION_TTL_HOURS: 12,
      SESSION_REMEMBER_DAYS: 7,
      APP_PUBLIC_URL: 'https://plovatto.github.io/SaudeMais',
      MAINTENANCE_SCHEDULER: true,
      EXAMPLE_ACCOUNT_RESET: false,
      SMTP_HOST: 'smtp.gmail.com',
      SMTP_PORT: 465,
      MAIL_DRIVER: 'smtp',
      SMTP_USER: 'saudemais.app@gmail.com',
      SMTP_PASS: 'app-password',
      MAIL_FROM: 'Saúde+ <saudemais.app@gmail.com>',
      TRANSLATION_PROVIDER: 'auto',
      TRANSLATION_MODELS_DIR: 'translation-models',
      TRANSLATION_IDLE_UNLOAD_MINUTES: 15,
      SIGNATURE_CA_PUBLIC_KEYS: [],
      ASSISTANT_ENABLED: false,
      OBJECT_STORAGE_REGION: 'auto',
    });
  });

  it('requires the SMTP driver and its settings in production', () => {
    const base = {
      NODE_ENV: 'production',
      CORS_ORIGIN: 'https://plovatto.github.io',
      TRUST_PROXY_HOPS: '1',
      DATABASE_URL: DB,
    };

    expect(captureError(() => parseEnv(base)).message).toContain('MAIL_DRIVER: Must be smtp in production');
    expect(captureError(() => parseEnv({ ...base, MAIL_DRIVER: 'smtp' })).message).toContain(
      'SMTP_PASS: Required when MAIL_DRIVER is smtp',
    );
  });

  it('normalizes CORS_ORIGIN to an origin, dropping path and credentials', () => {
    const env = parseEnv({ ...dev, CORS_ORIGIN: 'https://user:pass@plovatto.github.io/SaudeMais/' });

    expect(env.CORS_ORIGIN).toBe('https://plovatto.github.io');
  });

  it('treats empty values as unset', () => {
    const env = parseEnv({ ...dev, PORT: '', LOG_LEVEL: '', TRUST_PROXY_HOPS: '', CORS_ORIGIN: '' });

    expect(env).toMatchObject({
      PORT: 3001,
      LOG_LEVEL: 'info',
      TRUST_PROXY_HOPS: 0,
      CORS_ORIGIN: 'http://localhost:5173',
    });
  });

  it.each([
    ['PORT', '0'],
    ['PORT', '70000'],
    ['PORT', 'abc'],
    ['PORT', '0x50'],
    ['PORT', '80.5'],
    ['TRUST_PROXY_HOPS', '-1'],
    ['TRUST_PROXY_HOPS', '6'],
    ['NODE_ENV', 'staging'],
    ['LOG_LEVEL', 'verbose'],
    ['CORS_ORIGIN', 'javascript:alert(1)'],
    ['CORS_ORIGIN', 'ftp://files.example'],
    ['CORS_ORIGIN', 'https://a.github.io,https://b.github.io'],
    ['DATABASE_URL', 'mysql://user:pass@localhost/db'],
    ['DATABASE_URL', 'not-a-url'],
  ])('rejects %s=%s', (name, value) => {
    const error = captureError(() => parseEnv({ ...dev, [name]: value }));

    expect(error.message).toContain(`${name}:`);
  });

  it('requires DATABASE_URL in every environment', () => {
    const error = captureError(() => parseEnv({ NODE_ENV: 'development' }));

    expect(error.message).toContain('DATABASE_URL:');
  });

  it('accepts both postgres and postgresql schemes', () => {
    expect(parseEnv({ ...dev, DATABASE_URL: 'postgresql://u:p@h/db?sslmode=require' }).DATABASE_URL).toBe(
      'postgresql://u:p@h/db?sslmode=require',
    );
  });

  it('reports every problem at once', () => {
    const error = captureError(() => parseEnv({ NODE_ENV: 'production', PORT: 'abc', DATABASE_URL: DB }));

    expect(error.message).toContain('PORT:');
    expect(error.message).toContain('CORS_ORIGIN: Required in production');
  });

  it.each([
    ['PORT', 'secret-value-123'],
    ['NODE_ENV', 'secret-value-123'],
    ['LOG_LEVEL', 'secret-value-123'],
    ['TRUST_PROXY_HOPS', 'secret-value-123'],
    ['CORS_ORIGIN', 'ftp://user:secret-value-123@host'],
    ['DATABASE_URL', 'mysql://user:secret-value-123@host/db'],
  ])('never echoes the value of %s', (name, value) => {
    const error = captureError(() => parseEnv({ ...dev, [name]: value }));

    expect(error.message).toContain(name);
    expect(error.message).not.toContain('secret-value-123');
  });
});
