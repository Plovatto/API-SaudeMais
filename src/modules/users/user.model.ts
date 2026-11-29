import '../../docs/zod-extend.js';
import { z } from 'zod';
import { locales } from '../../database/schema/locales.js';
import { EARLIEST_BIRTH_DATE, roles } from '../../database/schema/users.js';
import { registry } from '../../docs/registry.js';
import { boundedText } from '../../lib/text.js';
import { invalidBirthDate, MAX_AGE_YEARS } from './user.messages.js';

const E164 = /^\+[1-9][0-9]{9,14}$/;

function normalizePhone(value: string): string {
  const digits = value.replace(/\D/g, '');
  if (value.startsWith('+')) return `+${digits}`;
  return digits.length === 10 || digits.length === 11 ? `+55${digits}` : `+${digits}`;
}

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export const personName = boundedText('O nome', 2, 120).openapi({
  description: 'Nome completo, de 2 a 120 caracteres.',
  example: 'Ana Maria Silva',
});

export const email = z
  .string()
  .transform(normalizeEmail)
  .pipe(z.email({ error: 'Informe um e-mail válido.' }).max(254, 'O e-mail pode ter até 254 caracteres.'))
  .openapi({ example: 'ana.silva@email.com' });

export const phoneNumber = z
  .string()
  .trim()
  .min(1, 'Informe um telefone válido com DDD.')
  .transform(normalizePhone)
  .pipe(z.string().regex(E164, 'Informe um telefone válido com DDD.'));

const phoneDescription = {
  description: 'Telefone com DDD. Números brasileiros sem código do país ganham `+55`; é gravado em E.164.',
  example: '(11) 98765-4321',
};

export const optionalPhone = z
  .union([z.literal('').transform(() => undefined), phoneNumber])
  .optional()
  .openapi(phoneDescription);

export const password = z
  .string()
  .min(8, 'A senha precisa ter pelo menos 8 caracteres.')
  .max(128, 'A senha pode ter até 128 caracteres.')
  .openapi({ example: 'senha-segura-123' });

type Confirmation = { password: string; passwordConfirmation: string };

export const passwordConfirmationMatches: [(data: Confirmation) => boolean, { path: string[]; message: string }] = [
  (data) => data.password === data.passwordConfirmation,
  { path: ['passwordConfirmation'], message: 'As senhas não conferem.' },
];

export const registerSchema = registry.register(
  'RegisterRequest',
  z
    .strictObject({
      fullName: personName,
      email,
      phone: optionalPhone,
      password,
      passwordConfirmation: z.string().openapi({ example: 'senha-segura-123' }),
      acceptTerms: z
        .literal(true, {
          error: 'É preciso aceitar os termos de uso e a política de privacidade.',
        })
        .openapi({
          description: 'Aceite dos termos de uso e da política de privacidade em vigor.',
        }),
    })
    .refine(...passwordConfirmationMatches),
);

export const updateProfileSchema = registry.register(
  'UpdateProfileRequest',
  z
    .strictObject({
      fullName: personName.optional(),
      phone: z
        .union([z.null(), z.literal('').transform(() => null), phoneNumber])
        .optional()
        .openapi({ ...phoneDescription, description: `${phoneDescription.description} Envie \`null\` para remover.` }),
      birthDate: z
        .union([
          z.null(),
          z.literal('').transform(() => null),
          z.iso.date(invalidBirthDate).refine((value) => value >= EARLIEST_BIRTH_DATE, invalidBirthDate),
        ])
        .optional()
        .openapi({
          description: `Data de nascimento (AAAA-MM-DD), de no máximo ${MAX_AGE_YEARS} anos atrás até hoje no fuso de São Paulo. Uma data já salva continua aceita. Envie \`null\` para remover.`,
          example: '1986-03-12',
        }),
      locale: z.enum(locales).optional().openapi({
        description: 'Idioma escolhido para a interface, os e-mails e as exportações: `pt` (português) ou `en` (inglês).',
        example: 'en',
      }),
    })
    .refine(
      (data) =>
        data.fullName !== undefined || data.phone !== undefined || data.birthDate !== undefined || data.locale !== undefined,
      {
        path: ['_root'],
        message: 'Envie o nome, o telefone, a data de nascimento ou o idioma.',
      },
    ),
);


export const changePasswordSchema = registry.register(
  'ChangePasswordRequest',
  z
    .strictObject({
      currentPassword: z.string().min(1, 'Informe a senha atual.').max(128).openapi({ example: 'senha-segura-123' }),
      password,
      passwordConfirmation: z.string().openapi({ example: 'nova-senha-segura-456' }),
    })
    .refine(...passwordConfirmationMatches),
);

export const sessionSchema = registry.register(
  'Session',
  z.object({
    id: z.uuid(),
    current: z.boolean().openapi({ description: 'Se é a sessão que fez esta requisição.' }),
    userAgent: z.string().nullable().openapi({ example: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)' }),
    createdAt: z.iso.datetime(),
    lastUsedAt: z.iso.datetime(),
    expiresAt: z.iso.datetime(),
  }),
);

export const loginSchema = registry.register(
  'LoginRequest',
  z.strictObject({
    email,
    password: z.string().min(1, 'Informe a senha.').max(128).openapi({ example: 'senha-segura-123' }),
    remember: z.boolean().default(false).openapi({
      description: '"Lembrar de mim": a sessão dura 7 dias em vez de 12 horas sem uso.',
    }),
  }),
);

export const publicUserSchema = registry.register(
  'User',
  z.object({
    id: z.uuid(),
    fullName: z.string().openapi({ example: 'Ana Maria Silva' }),
    email: z.string().openapi({ example: 'ana.silva@email.com' }),
    phone: z.string().nullable().openapi({ example: '+5511987654321' }),
    locale: z.enum(locales).nullable().openapi({
      description:
        'Idioma escolhido pela pessoa: `pt` (português) ou `en` (inglês). Nulo enquanto ela não escolheu; nesse caso e-mails e exportações saem em português.',
      example: 'pt',
    }),
    roles: z.array(z.enum(roles)).openapi({
      description: 'Perfis que a conta possui.',
      example: ['patient'],
    }),
  }),
);

export const profileSchema = registry.register(
  'Profile',
  publicUserSchema.extend({
    birthDate: z.iso.date().nullable().openapi({ description: 'Data de nascimento, se informada.', example: '1986-03-12' }),
    passwordChangedAt: z.iso
      .datetime()
      .nullable()
      .openapi({ description: 'Última troca de senha; nula se a senha nunca foi trocada.' }),
  }),
);

export const loginResponseSchema = registry.register(
  'LoginResponse',
  z.object({
    token: z.string().openapi({
      description: 'Token de sessão, enviado depois como `Authorization: Bearer <token>`.',
    }),
    expiresAt: z.iso.datetime().openapi({
      description: 'Quando a sessão expira se não for usada antes.',
    }),
    user: publicUserSchema,
  }),
);

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type PublicUser = z.infer<typeof publicUserSchema>;
export type LoginResponse = z.infer<typeof loginResponseSchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
export type SessionView = z.infer<typeof sessionSchema>;
export type Profile = z.infer<typeof profileSchema>;
