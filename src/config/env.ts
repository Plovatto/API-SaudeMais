import 'dotenv/config';
import '../lib/zod-locale.js';
import { z } from 'zod';
import { ed25519PublicKey } from '../lib/ed25519.js';

function integer(min: number, max: number, fallback: number) {
  return z
    .string()
    .regex(/^\d+$/, 'Expected a whole number')
    .transform(Number)
    .pipe(z.number().int().min(min).max(max))
    .default(fallback);
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('production'),
  PORT: integer(1, 65535, 3001),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  TRUST_PROXY_HOPS: integer(0, 5, 0),
  CORS_ORIGIN: z
    .url({ protocol: /^https?$/ })
    .refine((value) => !value.includes(','), 'Only one origin is allowed')
    .optional(),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  SESSION_TTL_HOURS: integer(1, 72, 12),
  SESSION_REMEMBER_DAYS: integer(1, 30, 7),
  ADMIN_EMAIL: z.email().optional(),
  ADMIN_PASSWORD: z.string().min(12, 'Use at least 12 characters').max(128).optional(),
  APP_PUBLIC_URL: z.url({ protocol: /^https?$/ }).optional(),
  MAINTENANCE_SCHEDULER: z.enum(['true', 'false']).optional(),
  EXAMPLE_ACCOUNT_RESET: z.enum(['true', 'false']).optional(),
  MAIL_DRIVER: z.enum(['console', 'smtp']).default('console'),
  SMTP_HOST: z.string().min(1).default('smtp.gmail.com'),
  SMTP_PORT: integer(1, 65535, 465),
  SMTP_USER: z.string().min(1).optional(),
  SMTP_PASS: z.string().min(1).optional(),
  MAIL_FROM: z.string().min(3).optional(),
  TRANSLATION_PROVIDER: z.enum(['auto', 'none', 'bergamot']).default('auto'),
  TRANSLATION_MODELS_DIR: z.string().min(1).default('translation-models'),
  TRANSLATION_IDLE_UNLOAD_MINUTES: integer(1, 1440, 15),
  SIGNATURE_CA_PUBLIC_KEYS: z
    .string()
    .transform((value) => value.split(',').map((key) => key.trim()).filter(Boolean))
    .refine((keys) => keys.length <= 5, 'Use at most 5 keys')
    .refine(
      (keys) => keys.every((key) => ed25519PublicKey(key) !== null),
      'Use base64 Ed25519 public keys (SPKI DER), separated by commas, like the ones printed by npm run sign:simulate -- --new-ca',
    )
    .default([]),
  ASSISTANT_ENABLED: z.enum(['true', 'false']).default('false'),
  GEMINI_API_KEY: z.string().min(1).optional(),
  OBJECT_STORAGE_ENDPOINT: z.url({ protocol: /^https?$/ }).optional(),
  OBJECT_STORAGE_REGION: z.string().min(1).default('auto'),
  OBJECT_STORAGE_BUCKET: z.string().min(1).optional(),
  OBJECT_STORAGE_ACCESS_KEY_ID: z.string().min(1).optional(),
  OBJECT_STORAGE_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  VAPID_PUBLIC_KEY: z.string().min(1).optional(),
  VAPID_PRIVATE_KEY: z.string().min(1).optional(),
  VAPID_SUBJECT: z
    .string()
    .regex(/^(mailto:\S+@\S+|https:\/\/\S+)$/, 'Use a mailto: address or an https: URL')
    .optional(),
});

export interface Env {
  NODE_ENV: 'development' | 'test' | 'production';
  PORT: number;
  LOG_LEVEL: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
  TRUST_PROXY_HOPS: number;
  CORS_ORIGIN: string;
  DATABASE_URL: string;
  SESSION_TTL_HOURS: number;
  SESSION_REMEMBER_DAYS: number;
  ADMIN_EMAIL?: string | undefined;
  ADMIN_PASSWORD?: string | undefined;
  APP_PUBLIC_URL: string;
  MAINTENANCE_SCHEDULER: boolean;
  EXAMPLE_ACCOUNT_RESET: boolean;
  MAIL_DRIVER: 'console' | 'smtp';
  SMTP_HOST: string;
  SMTP_PORT: number;
  SMTP_USER?: string | undefined;
  SMTP_PASS?: string | undefined;
  MAIL_FROM?: string | undefined;
  TRANSLATION_PROVIDER: 'auto' | 'none' | 'bergamot';
  TRANSLATION_MODELS_DIR: string;
  TRANSLATION_IDLE_UNLOAD_MINUTES: number;
  SIGNATURE_CA_PUBLIC_KEYS: string[];
  ASSISTANT_ENABLED: boolean;
  GEMINI_API_KEY?: string | undefined;
  OBJECT_STORAGE_ENDPOINT?: string | undefined;
  OBJECT_STORAGE_REGION: string;
  OBJECT_STORAGE_BUCKET?: string | undefined;
  OBJECT_STORAGE_ACCESS_KEY_ID?: string | undefined;
  OBJECT_STORAGE_SECRET_ACCESS_KEY?: string | undefined;
  VAPID_PUBLIC_KEY?: string | undefined;
  VAPID_PRIVATE_KEY?: string | undefined;
  VAPID_SUBJECT?: string | undefined;
}

const DEV_CORS_ORIGIN = 'http://localhost:5173';

export function parseEnv(source: Record<string, string | undefined>): Env {
  const cleaned = Object.fromEntries(Object.entries(source).filter(([, value]) => value !== ''));
  const parsed = envSchema.safeParse(cleaned);

  const problems = parsed.success
    ? []
    : parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);

  const nodeEnv = parsed.success ? parsed.data.NODE_ENV : cleaned.NODE_ENV;
  if ((nodeEnv ?? 'production') === 'production' && cleaned.CORS_ORIGIN === undefined) {
    problems.push('CORS_ORIGIN: Required in production');
  }
  const production = (nodeEnv ?? 'production') === 'production';
  if (production && cleaned.APP_PUBLIC_URL === undefined) {
    problems.push('APP_PUBLIC_URL: Required in production');
  }
  if (production && cleaned.MAIL_DRIVER !== 'smtp') {
    problems.push('MAIL_DRIVER: Must be smtp in production');
  }
  if (cleaned.MAIL_DRIVER === 'smtp') {
    for (const name of ['SMTP_USER', 'SMTP_PASS', 'MAIL_FROM'] as const) {
      if (cleaned[name] === undefined) problems.push(`${name}: Required when MAIL_DRIVER is smtp`);
    }
  }
  if ((cleaned.ADMIN_EMAIL === undefined) !== (cleaned.ADMIN_PASSWORD === undefined)) {
    problems.push('ADMIN_EMAIL and ADMIN_PASSWORD: Set both or neither');
  }
  if ((nodeEnv ?? 'production') === 'production' && cleaned.TRUST_PROXY_HOPS === undefined) {
    problems.push('TRUST_PROXY_HOPS: Required in production');
  }
  if (cleaned.ASSISTANT_ENABLED === 'true' && cleaned.GEMINI_API_KEY === undefined) {
    problems.push('GEMINI_API_KEY: Required when ASSISTANT_ENABLED is true');
  }

  const storageSettings = ['OBJECT_STORAGE_BUCKET', 'OBJECT_STORAGE_ACCESS_KEY_ID', 'OBJECT_STORAGE_SECRET_ACCESS_KEY'] as const;
  if (storageSettings.some((name) => cleaned[name] !== undefined)) {
    for (const name of storageSettings) {
      if (cleaned[name] === undefined) problems.push(`${name}: Required when image storage is configured`);
    }
  }

  const pushSettings = ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT'] as const;
  if (pushSettings.some((name) => cleaned[name] !== undefined)) {
    for (const name of pushSettings) {
      if (cleaned[name] === undefined) problems.push(`${name}: Required when web push is configured`);
    }
  }

  if (!parsed.success || problems.length > 0) {
    throw new Error(`Invalid environment variables\n- ${problems.join('\n- ')}`);
  }

  return {
    ...parsed.data,
    CORS_ORIGIN: new URL(parsed.data.CORS_ORIGIN ?? DEV_CORS_ORIGIN).origin,
    APP_PUBLIC_URL: (parsed.data.APP_PUBLIC_URL ?? DEV_CORS_ORIGIN).replace(/\/+$/, ''),
    MAINTENANCE_SCHEDULER: (parsed.data.MAINTENANCE_SCHEDULER ?? String(production)) === 'true',
    EXAMPLE_ACCOUNT_RESET: (parsed.data.EXAMPLE_ACCOUNT_RESET ?? 'false') === 'true',
    ASSISTANT_ENABLED: parsed.data.ASSISTANT_ENABLED === 'true',
  };
}

export const env = parseEnv(process.env);
