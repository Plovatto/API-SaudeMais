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
  description: 'Full name, from 2 to 120 characters.',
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
  description: 'Phone number with area code. Brazilian numbers without a country code get `+55`; it is stored in E.164.',
  example: '(11) 98765-4321',
};

export const optionalPhone = z
  .union([z.literal('').transform(() => undefined), phoneNumber])
  .optional()
  .openapi(phoneDescription);

export const phoneChange = z
  .union([z.null(), z.literal('').transform(() => null), phoneNumber])
  .optional()
  .openapi({ ...phoneDescription, description: `${phoneDescription.description} Send \`null\` to remove it.` });

export const cpf = z
  .string()
  .max(20, localized(invalidCpf))
  .transform(cpfDigits)
  .refine(isValidCpf, localized(invalidCpf))
  .openapi({
    description: 'CPF with or without punctuation; it is stored with only the 11 digits, after checking the check digits.',
    example: '529.982.247-25',
  });

export const sex = z.enum(sexes, localized(invalidSex)).openapi({
  description:
    'Clinical sex, used to read exams and for prescriptions: `female`, `male` or `intersex`. It is not gender identity.',
  example: 'female',
});

export const birthDate = z.iso
  .date(localized(invalidBirthDate))
  .refine((value) => value >= EARLIEST_BIRTH_DATE, localized(invalidBirthDate))
  .openapi({
    description: `Date of birth (YYYY-MM-DD), from at most ${MAX_AGE_YEARS} years ago up to today in the São Paulo time zone.`,
    example: '1986-03-12',
  });

export const maskedCpf = z.string().nullable().openapi({
  description:
    'Masked CPF, with only the six middle digits visible (`***.982.247-**`); null while the account has no CPF.',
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
  .openapi({ example: 'secure-password-123' });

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
      passwordConfirmation: z.string().openapi({ example: 'secure-password-123' }),
      acceptTerms: z
        .literal(true, {
          ...localized({
            pt: 'É preciso aceitar os termos de uso e a política de privacidade.',
            en: 'You must accept the terms of use and the privacy policy.',
          }),
        })
        .openapi({
          description: 'Acceptance of the terms of use and the privacy policy in effect.',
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
        description: `Date of birth (YYYY-MM-DD), from at most ${MAX_AGE_YEARS} years ago up to today in the São Paulo time zone. A date already saved is still accepted. It cannot be removed.`,
        example: '1986-03-12',
      }),
      cpf: cpf.optional().openapi({
        description:
          'CPF with or without punctuation. It can only be provided while the account has no CPF; once saved, resending the same number changes nothing and a different number is refused.',
        example: '529.982.247-25',
      }),
      sex: sex.optional(),
      locale: z.enum(locales).optional().openapi({
        description:
          'Language for the interface, e-mails, push notifications and exports: `pt` (Portuguese) or `en` (English). Send it with `localeChosen`.',
        example: 'en',
      }),
      localeChosen: z.boolean().optional().openapi({
        description:
          'Whether the person picked `locale` by hand (`true`) or the client saved the system language automatically (`false`, the default when omitted). Only accepted together with `locale`.',
        example: true,
      }),
    })
    .refine((data) => data.localeChosen === undefined || data.locale !== undefined, {
      path: ['locale'],
      ...localized({
        pt: 'Envie o idioma junto com a indicação de escolha manual.',
        en: 'Send the language together with the manual choice flag.',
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
  .openapi({ example: 'secure-password-123' });

export const changePasswordSchema = registry.register(
  'ChangePasswordRequest',
  z
    .strictObject({
      currentPassword,
      password,
      passwordConfirmation: z.string().openapi({ example: 'new-secure-password-456' }),
    })
    .refine(...passwordConfirmationMatches),
);

export const sessionSchema = registry.register(
  'Session',
  z.object({
    id: z.uuid(),
    current: z.boolean().openapi({ description: 'Whether this is the session that made this request.' }),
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
    })).max(128).openapi({ example: 'secure-password-123' }),
    remember: z.boolean().default(false).openapi({
      description: '"Remember me": the session lasts 7 days instead of 12 hours without use.',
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
        'Language of the person: `pt` (Portuguese) or `en` (English). The client saves the system language on each sign-in until the person picks one by hand. Null while nothing was saved; e-mails then follow the language of the request that caused them, or Portuguese.',
      example: 'pt',
    }),
    localeChosen: z.boolean().openapi({
      description:
        'Whether the person picked `locale` by hand. While false, the client replaces `locale` with the system language on each sign-in; once true, the choice sticks.',
      example: false,
    }),
    roles: z.array(z.enum(roles)).openapi({
      description: 'Roles the account has.',
      example: ['patient'],
    }),
  }),
);

export const profileSchema = registry.register(
  'Profile',
  publicUserSchema.extend({
    birthDate: z.iso.date().nullable().openapi({ description: 'Date of birth, if provided.', example: '1986-03-12' }),
    cpf: z
      .string()
      .nullable()
      .openapi({ description: 'Full CPF, with only the 11 digits; null if the account has no CPF yet.', example: '52998224725' }),
    sex: z.enum(sexes).nullable().openapi({ description: 'Clinical sex; null if not provided yet.', example: 'female' }),
    identityComplete: z.boolean().openapi({
      description:
        'Whether the account already has CPF, sex and date of birth. Without them, booking appointments and exams is refused with `PATIENT_IDENTITY_INCOMPLETE`.',
    }),
    passwordChangedAt: z.iso
      .datetime()
      .nullable()
      .openapi({ description: 'Last password change; null if the password was never changed.' }),
  }),
);

export const loginResponseSchema = registry.register(
  'LoginResponse',
  z.object({
    token: z.string().openapi({
      description: 'Session token, sent afterwards as `Authorization: Bearer <token>`.',
    }),
    expiresAt: z.iso.datetime().openapi({
      description: 'When the session expires if not used before.',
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
