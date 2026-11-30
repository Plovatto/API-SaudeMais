import '../../docs/zod-extend.js';
import { z } from 'zod';
import { registry } from '../../docs/registry.js';
import { localized } from '../../lib/messages.js';
import { paginatedSchema, paginationQuery } from '../../lib/pagination.js';
import { uuidParam } from '../../lib/params.js';
import { searchText } from '../../lib/search.js';
import { DAY } from '../../lib/time.js';
import { readerName } from '../catalog/catalog.model.js';

export const MAX_AVAILABILITY_DAYS = 31;

export const doctorsQuery = paginationQuery.extend({
  specialtyId: uuidParam.optional().openapi({ description: 'Só médicos que atendem esta especialidade, entre todas as dele.' }),
  id: uuidParam.optional().openapi({ description: 'Só este médico, por exemplo o do retorno sugerido.' }),
  search: searchText.openapi({ description: 'Parte do nome do médico, sem distinguir acentos nem maiúsculas.' }),
});

export const specialtyRefSchema = z.object({
  id: z.uuid(),
  name: readerName('Nutrição'),
  council: z.string().openapi({ example: 'CRN' }),
});

export const doctorSpecialtySchema = registry.register(
  'DoctorSpecialty',
  specialtyRefSchema.extend({
    rqe: z
      .string()
      .nullable()
      .openapi({ description: 'Registro de Qualificação de Especialista, quando informado.', example: '12345' }),
  }),
);

export const doctorSchema = registry.register(
  'Doctor',
  z.object({
    id: z.uuid(),
    fullName: z.string().openapi({ example: 'Dra. Ana Ferreira' }),
    specialty: specialtyRefSchema.openapi({ description: 'Especialidade principal: a primeira de `specialties`, ou seja, a primeira especialidade ativa do médico.' }),
    specialties: z.array(doctorSpecialtySchema).openapi({
      description: 'Especialidades ativas que o médico atende, na ordem definida; a primeira é a principal.',
    }),
    unit: z.object({
      id: z.uuid(),
      name: readerName('Unidade Central'),
      address: z.string().openapi({ example: 'Rua das Flores, 123 - Centro, São Paulo - SP' }),
      phone: z.string().openapi({ example: '+551133334444' }),
    }),
    registry: z.object({
      number: z.string().openapi({ example: '45210' }),
      uf: z.string().openapi({ example: 'SP' }),
    }),
    seenBefore: z.boolean().openapi({
      description:
        'Se você já teve uma consulta concluída com este médico. Só então dá para marcar um retorno (`follow_up`) sem um retorno sugerido.',
      example: true,
    }),
  }),
);

export const doctorPageSchema = registry.register('DoctorPage', paginatedSchema(doctorSchema));

export const civilDay = z.iso.date(localized({
  pt: 'Use uma data no formato AAAA-MM-DD.',
  en: 'Use a date in the YYYY-MM-DD format.',
}));

export const periodShape = {
  from: civilDay.openapi({ description: 'Primeiro dia, no fuso de São Paulo.', example: '2026-11-23' }),
  to: civilDay.openapi({ description: 'Último dia, incluído.', example: '2026-11-27' }),
};

export const endNotBeforeStart = {
  path: ['to'],
  ...localized({
    pt: 'A data final precisa ser igual ou posterior à inicial.',
    en: 'The end date must be the same as or later than the start date.',
  }),
};

export function withPeriodRules<T extends z.ZodType<{ from: string; to: string }>>(
  schema: T,
  maxDays = MAX_AVAILABILITY_DAYS,
): T {
  return schema
    .refine(({ from, to }) => to >= from, endNotBeforeStart)
    .refine(({ from, to }) => Date.parse(to) - Date.parse(from) < maxDays * DAY, {
      path: ['to'],
      ...localized({
        pt: `Consulte no máximo ${maxDays} dias por vez.`,
        en: `Query at most ${maxDays} days at a time.`,
      }),
    });
}

export const reschedulingShape = {
  rescheduling: uuidParam.optional().openapi({
    description:
      'Agendamento do paciente logado que está sendo reagendado: ele não ocupa a vaga dele na lista, para a tela de reagendar oferecer também os horários que ele libera. Ignorado se o agendamento não for do paciente logado.',
  }),
};

export const availabilityQuery = withPeriodRules(z.strictObject({ ...periodShape, ...reschedulingShape }));

export const slotSchema = z.object({
  startsAt: z.iso.datetime().openapi({ example: '2026-11-23T11:00:00.000Z' }),
  endsAt: z.iso.datetime().openapi({ example: '2026-11-23T11:30:00.000Z' }),
});

export const availabilitySchema = registry.register(
  'DoctorAvailability',
  z.object({
    days: z
      .array(
        z.object({
          date: z.iso.date().openapi({ description: 'Dia no fuso de São Paulo.', example: '2026-11-23' }),
          slots: z.array(slotSchema).openapi({ description: 'Vagas livres do dia, em ordem.' }),
        }),
      )
      .openapi({ description: 'Só os dias do período com ao menos uma vaga livre, em ordem.' }),
  }),
);

export type DoctorsQuery = z.infer<typeof doctorsQuery>;
export type AvailabilityQuery = z.infer<typeof availabilityQuery>;
export type Doctor = z.infer<typeof doctorSchema>;
export type DoctorSpecialtyView = z.infer<typeof doctorSpecialtySchema>;
export type Availability = z.infer<typeof availabilitySchema>;
