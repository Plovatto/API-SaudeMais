import '../../docs/zod-extend.js';
import { z } from 'zod';
import { locales } from '../../database/schema/locales.js';
import { EARLIEST_BIRTH_DATE, roles, sexes } from '../../database/schema/users.js';
import { registry } from '../../docs/registry.js';
import { localized } from '../../lib/messages.js';
import { cpfDigits, isValidCpf } from '../../lib/cpf.js';
import { boundedText } from '../../lib/text.js';
import { invalidBirthDate, invalidCpf, invalidSex, MAX_AGE_YEARS } from './user.messages.js';

const E164 = /^\+[1-9][0-9]{9,14}$/;

const phoneError = localized({
  pt: 'Informe um telefone válido com DDD.',
  en: 'Enter a valid phone number with area code.',
});

function normalizePhone(value: string): string {
  const digits = value.replace(/\D/g, '');
  if (value.startsWith('+')) return `+${digits}`;
  return digits.length === 10 || digits.length === 11 ? `+55${digits}` : `+${digits}`;
}

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export const personName = boundedText({ pt: 'O nome', en: 'The name' }, 2, 120).openapi({
  description: 'Nome completo, de 2 a 120 caracteres.',
  example: 'Ana Maria Silva',
});

export const email = z
  .string()
  .transform(normalizeEmail)
  .pipe(z.email(localized({
    pt: 'Informe um e-mail válido.',
    en: 'Enter a valid e-mail.',
  })).max(254, localized({ pt: 'O e-mail pode ter até 254 caracteres.', en: 'The e-mail can have up to 254 characters.' })))
  .openapi({ example: 'ana.silva@email.com' });

export const phoneNumber = z
  .string()
  .trim()
  .min(1, phoneError)
  .transform(normalizePhone)
  .pipe(z.string().regex(E164, phoneError));

const phoneDescription = {
  description: 'Telefone com DDD. Números brasileiros sem código do país ganham `+55`; é gravado em E.164.',
  example: '(11) 98765-4321',
};

export const optionalPhone = z
  .union([z.literal('').transform(() => undefined), phoneNumber])
  .optional()
  .openapi(phoneDescription);

export const phoneChange = z
  .union([z.null(), z.literal('').transform(() => null), phoneNumber])
  .optional()
  .openapi({ ...phoneDescription, description: `${phoneDescription.description} Envie \`null\` para remover.` });

export const cpf = z
  .string()
  .max(20, localized(invalidCpf))
  .transform(cpfDigits)
  .refine(isValidCpf, localized(invalidCpf))
  .openapi({
    description: 'CPF com ou sem pontuação; é gravado só com os 11 dígitos, depois de conferir os dígitos verificadores.',
    example: '529.982.247-25',
  });

export const sex = z.enum(sexes, localized(invalidSex)).openapi({
  description:
    'Sexo clínico, usado na leitura de exames e na prescrição: `female` (feminino), `male` (masculino) ou `intersex` (intersexo). Não é identidade de gênero.',
  example: 'female',
});

export const birthDate = z.iso
  .date(localized(invalidBirthDate))
  .refine((value) => value >= EARLIEST_BIRTH_DATE, localized(invalidBirthDate))
  .openapi({
    description: `Data de nascimento (AAAA-MM-DD), de no máximo ${MAX_AGE_YEARS} anos atrás até hoje no fuso de São Paulo.`,
    example: '1986-03-12',
  });

export const maskedCpf = z.string().nullable().openapi({
  description:
    'CPF mascarado, com só os seis dígitos do meio à mostra (`***.982.247-**`); nulo enquanto a conta não tem CPF.',
  example: '***.982.247-**',
});

export const password = z
  .string()
  .min(8, localized({
    pt: 'A senha precisa ter pelo menos 8 caracteres.',
    en: 'The password must have at least 8 characters.',
  }))
  .max(128, localized({
    pt: 'A senha pode ter até 128 caracteres.',
    en: 'The password can have up to 128 characters.',
  }))
  .openapi({ example: 'senha-segura-123' });

type Confirmation = { password: string; passwordConfirmation: string };

export const passwordConfirmationMatches: [(data: Confirmation) => boolean, { path: string[]; error: () => string }] = [
  (data) => data.password === data.passwordConfirmation,
  { path: ['passwordConfirmation'], ...localized({
    pt: 'As senhas não conferem.',
    en: 'The passwords do not match.',
  }) },
];

export const registerSchema = registry.register(
  'RegisterRequest',
  z
    .strictObject({
      fullName: personName,
      email,
      phone: optionalPhone,
      cpf,
      sex,
      birthDate,
      password,
      passwordConfirmation: z.string().openapi({ example: 'senha-segura-123' }),
      acceptTerms: z
        .literal(true, {
          ...localized({
            pt: 'É preciso aceitar os termos de uso e a política de privacidade.',
            en: 'You must accept the terms of use and the privacy policy.',
          }),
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
      phone: phoneChange,
      birthDate: birthDate.optional().openapi({
        description: `Data de nascimento (AAAA-MM-DD), de no máximo ${MAX_AGE_YEARS} anos atrás até hoje no fuso de São Paulo. Uma data já salva continua aceita. Não pode ser removida.`,
        example: '1986-03-12',
      }),
      cpf: cpf.optional().openapi({
        description:
          'CPF com ou sem pontuação. Só pode ser informado enquanto a conta não tem CPF; depois de salvo, reenviar o mesmo número não muda nada e outro número é recusado.',
        example: '529.982.247-25',
      }),
      sex: sex.optional(),
      locale: z.enum(locales).optional().openapi({
        description: 'Idioma escolhido para a interface, os e-mails e as exportações: `pt` (português) ou `en` (inglês).',
        example: 'en',
      }),
    })
    .refine(
      (data) =>
        data.fullName !== undefined ||
        data.phone !== undefined ||
        data.birthDate !== undefined ||
        data.cpf !== undefined ||
        data.sex !== undefined ||
        data.locale !== undefined,
      {
        path: ['_root'],
        ...localized({
          pt: 'Envie o nome, o telefone, a data de nascimento, o CPF, o sexo ou o idioma.',
          en: 'Send the name, the phone, the date of birth, the CPF, the sex or the language.',
        }),
      },
    ),
);


export const currentPassword = z
  .string()
  .min(1, localized({ pt: 'Informe a senha atual.', en: 'Enter the current password.' }))
  .max(128)
  .openapi({ example: 'senha-segura-123' });

export const changePasswordSchema = registry.register(
  'ChangePasswordRequest',
  z
    .strictObject({
      currentPassword,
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
    password: z.string().min(1, localized({
      pt: 'Informe a senha.',
      en: 'Enter the password.',
    })).max(128).openapi({ example: 'senha-segura-123' }),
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
    cpf: z
      .string()
      .nullable()
      .openapi({ description: 'CPF completo, só com os 11 dígitos; nulo se a conta ainda não tem CPF.', example: '52998224725' }),
    sex: z.enum(sexes).nullable().openapi({ description: 'Sexo clínico; nulo se ainda não informado.', example: 'female' }),
    identityComplete: z.boolean().openapi({
      description:
        'Se a conta já tem CPF, sexo e data de nascimento. Sem eles, agendar consultas e exames é recusado com `PATIENT_IDENTITY_INCOMPLETE`.',
    }),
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
