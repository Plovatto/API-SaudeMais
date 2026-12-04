import '../../docs/zod-extend.js';
import { z } from 'zod';
import { MAX_DOCTOR_SPECIALTIES } from '../../database/schema/catalog.js';
import { RQE_PATTERN } from '../../database/schema/doctor-profiles.js';
import { roles } from '../../database/schema/users.js';
import { nullableRef } from '../../docs/common-schemas.js';
import { registry } from '../../docs/registry.js';
import { localized, translate } from '../../lib/messages.js';
import { paginatedSchema, paginationQuery } from '../../lib/pagination.js';
import { uuidParam } from '../../lib/params.js';
import { searchText } from '../../lib/search.js';
import { readerName } from '../catalog/catalog.model.js';
import { doctorSpecialtySchema } from '../doctors/doctors.model.js';
import { cpf, email, maskedCpf, optionalPhone, personName, phoneChange, publicUserSchema } from '../users/user.model.js';

const ufs = [
  'AC',
  'AL',
  'AM',
  'AP',
  'BA',
  'CE',
  'DF',
  'ES',
  'GO',
  'MA',
  'MG',
  'MS',
  'MT',
  'PA',
  'PB',
  'PE',
  'PI',
  'PR',
  'RJ',
  'RN',
  'RO',
  'RR',
  'RS',
  'SC',
  'SE',
  'SP',
  'TO',
] as const;

export const usersQuery = paginationQuery.extend({
  search: searchText.openapi({ description: 'Part of the name (ignoring accents and letter case) or of the e-mail.' }),
  role: z.enum(roles).optional().openapi({
    description:
      'Only accounts with this role. `patient` returns only people who are just patients, with no doctor or admin role.',
  }),
  status: z.enum(['active', 'inactive']).optional().openapi({ description: 'Only active accounts or only deactivated ones.' }),
});

export const roleParams = z.strictObject({
  id: uuidParam,
  role: z.literal('admin', localized({
    pt: 'Por esta rota só se concede o perfil de administrador.',
    en: 'This route only grants the admin role.',
  })),
});

const registryNumber = z
  .string()
  .trim()
  .regex(
    /^[1-9][0-9]{0,9}$/,
    localized({
      pt: 'Informe o número do registro só com dígitos, sem zeros à esquerda.',
      en: 'Enter the registration number with digits only, without leading zeros.',
    }),
  )
  .openapi({ example: '123456' });

const registryUf = z
  .string()
  .trim()
  .toUpperCase()
  .pipe(z.enum(ufs, localized({ pt: 'Informe a UF do registro.', en: 'Enter the registration state.' })))
  .openapi({ example: 'SP' });

const rqe = z
  .string()
  .trim()
  .regex(
    new RegExp(RQE_PATTERN),
    localized({
      pt: 'Informe o RQE só com dígitos (até 6), sem zeros à esquerda.',
      en: 'Enter the RQE with digits only (up to 6), without leading zeros.',
    }),
  )
  .openapi({ description: 'Specialist Qualification Registry (RQE); optional.', example: '12345' });

const doctorSpecialtyInputSchema = registry.register(
  'DoctorSpecialtyInput',
  z.strictObject({
    specialtyId: uuidParam,
    rqe: rqe.nullable().optional(),
  }),
);

const specialtiesInput = z
  .array(doctorSpecialtyInputSchema)
  .min(1, localized({ pt: 'Informe ao menos uma especialidade.', en: 'Enter at least one specialty.' }))
  .max(
    MAX_DOCTOR_SPECIALTIES,
    localized({
      pt: `Informe no máximo ${MAX_DOCTOR_SPECIALTIES} especialidades.`,
      en: `Enter at most ${MAX_DOCTOR_SPECIALTIES} specialties.`,
    }),
  )
  .refine(
    (items) => new Set(items.map(({ specialtyId }) => specialtyId)).size === items.length,
    localized({ pt: 'Não repita a mesma especialidade.', en: 'Do not repeat the same specialty.' }),
  )
  .openapi({
    description:
      'Doctor specialties, in order; the first is the main one. All must belong to the same council, and the total cannot exceed the policy `maxDoctorSpecialties` when the list gains a new specialty.',
    example: [{ specialtyId: '0190f6a1-0000-7000-8000-000000000001', rqe: '12345' }],
  });

export const doctorProfileInputSchema = registry.register(
  'DoctorProfileInput',
  z.strictObject({ specialties: specialtiesInput, unitId: uuidParam, registryNumber, registryUf }),
);

export const createUserSchema = registry.register(
  'CreateUserInput',
  z
    .strictObject({
      fullName: personName,
      email,
      phone: optionalPhone,
      role: z.enum(roles, localized({
          pt: 'Escolha o perfil: paciente, médico ou administrador.',
          en: 'Choose the role: patient, doctor or admin.',
        })).openapi({
        description:
          'Role of the new account. Every account is also a patient; `doctor` and `admin` add their own role to the patient role.',
        example: 'doctor',
      }),
      doctorProfile: doctorProfileInputSchema.optional().openapi({
        description: 'Specialties, unit and registration. Required when `role` is `doctor`; not allowed for the other roles.',
      }),
    })
    .superRefine(({ role, doctorProfile }, context) => {
      if ((role === 'doctor') === (doctorProfile !== undefined)) return;
      context.addIssue({
        code: 'custom',
        path: ['doctorProfile'],
        message: translate(
          role === 'doctor'
            ? {
                pt: 'Informe especialidades, unidade e registro do médico.',
                en: "Enter the doctor's specialties, unit and registration.",
              }
            : {
                pt: 'Envie o perfil médico só para o perfil de médico.',
                en: 'Send the doctor profile only for the doctor role.',
              },
        ),
      });
    })
    .openapi({
      example: {
        fullName: 'Carla Mendes',
        email: 'carla.mendes@email.com',
        phone: '(11) 98765-4321',
        role: 'doctor',
        doctorProfile: {
          specialties: [{ specialtyId: '0190f6a1-0000-7000-8000-000000000001', rqe: '12345' }],
          unitId: '0190f6a1-0000-7000-8000-000000000002',
          registryNumber: '123456',
          registryUf: 'SP',
        },
      },
    }),
);

export const updateUserSchema = registry.register(
  'UpdateUserRequest',
  z
    .strictObject({
      fullName: personName.optional(),
      phone: phoneChange,
      cpf: cpf.optional().openapi({
        description:
          'Correction of the person CPF, with or without punctuation; it must be valid and not belong to another account. The audit log stores only the old and new values, masked.',
        example: '529.982.247-25',
      }),
    })
    .refine((data) => data.fullName !== undefined || data.phone !== undefined || data.cpf !== undefined, {
      path: ['_root'],
      ...localized({ pt: 'Envie o nome, o telefone ou o CPF.', en: 'Send the name, the phone or the CPF.' }),
    }),
);

export const updateDoctorProfileSchema = registry.register(
  'UpdateDoctorProfileInput',
  z
    .strictObject({
      specialties: specialtiesInput.optional(),
      unitId: uuidParam.optional(),
      registryNumber: registryNumber.optional(),
      registryUf: registryUf.optional(),
    })
    .refine((data) => Object.values(data).some((value) => value !== undefined), {
      path: ['_root'],
      ...localized({ pt: 'Envie ao menos um campo.', en: 'Send at least one field.' }),
    }),
);

const doctorProfileSchema = registry.register(
  'DoctorProfile',
  z.object({
    specialties: z
      .array(doctorSpecialtySchema)
      .openapi({ description: 'All of the doctor specialties, in order; the first is the main one.' }),
    council: z.string().openapi({ example: 'CRM' }),
    unitId: z.uuid(),
    unitName: readerName('Central Unit'),
    registryNumber: z.string().openapi({ example: '123456' }),
    registryUf: z.string().openapi({ example: 'SP' }),
  }),
);

const adminUserSchema = registry.register(
  'AdminUser',
  publicUserSchema.extend({
    cpf: maskedCpf,
    heldCpf: maskedCpf.openapi({
      description:
        'Masked CPF given at sign-up that already belonged to another account; it is unverified and not used to identify the person. Null when there is none. Correcting the CPF clears it.',
    }),
    deactivatedAt: z.iso.datetime().nullable(),
    anonymizedAt: z.iso
      .datetime()
      .nullable()
      .openapi({
        description:
          'When the person deleted their own account. A deleted account stays deactivated forever, with its name and e-mail replaced, and cannot be reactivated or changed.',
      }),
    createdAt: z.iso.datetime(),
    exceedsSpecialtyLimit: z.boolean().openapi({
      description:
        'True when the doctor has more specialties than the current policy limit (the limit was lowered afterwards); they keep the ones they have but cannot gain new ones.',
    }),
  }),
);

export const adminUserDetailSchema = registry.register(
  'AdminUserDetail',
  adminUserSchema.extend({ doctorProfile: nullableRef(doctorProfileSchema) }),
);

export const adminUserPageSchema = registry.register('AdminUserPage', paginatedSchema(adminUserSchema));

export const deactivationImpactSchema = registry.register(
  'DeactivationImpact',
  z.object({
    futureAppointmentsAsPatient: z.number().int().openapi({ description: 'The person future appointments and exams.' }),
    futureAppointmentsAsDoctor: z.number().int().openapi({ description: 'Future appointments they attend to.' }),
  }),
);

export type UsersQuery = z.infer<typeof usersQuery>;
export type CreateUserInput = z.infer<typeof createUserSchema>;
export type DoctorProfileInput = z.infer<typeof doctorProfileInputSchema>;
export type UpdateUserInput = z.infer<typeof updateUserSchema>;
export type UpdateDoctorProfileInput = z.infer<typeof updateDoctorProfileSchema>;
export type DoctorProfile = z.infer<typeof doctorProfileSchema>;
export type AdminUser = z.infer<typeof adminUserSchema>;
export type AdminUserDetail = z.infer<typeof adminUserDetailSchema>;
export type DeactivationImpact = z.infer<typeof deactivationImpactSchema>;
