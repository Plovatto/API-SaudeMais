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
  search: searchText.openapi({ description: 'Parte do nome (sem distinguir acentos nem maiúsculas) ou do e-mail.' }),
  role: z.enum(roles).optional().openapi({
    description:
      'Só contas com este perfil. `patient` traz só quem é apenas paciente, sem perfil de médico nem de administrador.',
  }),
  status: z.enum(['active', 'inactive']).optional().openapi({ description: 'Só contas ativas ou só desativadas.' }),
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
  .openapi({ description: 'Registro de Qualificação de Especialista; opcional.', example: '12345' });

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
      'Especialidades do médico, em ordem; a primeira é a principal. Todas precisam ser do mesmo conselho, e o total não pode passar de `maxDoctorSpecialties` da política quando a lista ganha uma especialidade nova.',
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
          'Perfil da nova conta. Toda conta também é paciente; `doctor` e `admin` somam o próprio perfil ao de paciente.',
        example: 'doctor',
      }),
      doctorProfile: doctorProfileInputSchema.optional().openapi({
        description: 'Especialidades, unidade e registro. Obrigatório quando `role` é `doctor`; proibido nos outros perfis.',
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
          'Correção do CPF da pessoa, com ou sem pontuação; precisa ser válido e não pertencer a outra conta. A auditoria guarda só os valores antigo e novo mascarados.',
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
      .openapi({ description: 'Todas as especialidades do médico, em ordem; a primeira é a principal.' }),
    council: z.string().openapi({ example: 'CRM' }),
    unitId: z.uuid(),
    unitName: readerName('Unidade Central'),
    registryNumber: z.string().openapi({ example: '123456' }),
    registryUf: z.string().openapi({ example: 'SP' }),
  }),
);

const adminUserSchema = registry.register(
  'AdminUser',
  publicUserSchema.extend({
    cpf: maskedCpf,
    deactivatedAt: z.iso.datetime().nullable(),
    anonymizedAt: z.iso
      .datetime()
      .nullable()
      .openapi({
        description:
          'Quando a pessoa excluiu a própria conta. Conta excluída fica desativada para sempre, com nome e e-mail substituídos, e não pode ser reativada nem alterada.',
      }),
    createdAt: z.iso.datetime(),
    exceedsSpecialtyLimit: z.boolean().openapi({
      description:
        'Verdadeiro quando o médico tem mais especialidades que o limite atual da política (o limite foi reduzido depois); ele mantém as que tem, mas não pode ganhar novas.',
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
    futureAppointmentsAsPatient: z.number().int().openapi({ description: 'Consultas e exames futuros da pessoa.' }),
    futureAppointmentsAsDoctor: z.number().int().openapi({ description: 'Consultas futuras que ela atende.' }),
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
