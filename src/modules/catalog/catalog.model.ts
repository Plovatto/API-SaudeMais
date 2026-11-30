import '../../docs/zod-extend.js';
import { uuidParam } from '../../lib/params.js';
import { z } from 'zod';
import {
  DEFAULT_ACTIVE_LIMIT,
  DEFAULT_DOCTOR_SPECIALTIES,
  examKinds,
  MAX_ACTIVE_LIMIT,
  MAX_DOCTOR_SPECIALTIES,
} from '../../database/schema/catalog.js';
import { registry } from '../../docs/registry.js';
import { paginatedSchema, paginationQuery } from '../../lib/pagination.js';
import { searchText } from '../../lib/search.js';
import { localized } from '../../lib/messages.js';
import { boundedText } from '../../lib/text.js';
import { endMinute, endsAfterStart, startMinute, weekday, weekList } from '../../lib/week.js';
import { translationDetails, translationsInput } from '../content-translations/content-translations.model.js';
import { phoneNumber } from '../users/user.model.js';

export const MAX_BOOKING_HORIZON_DAYS = 365;

const catalogName = boundedText({ pt: 'O nome', en: 'The name' }, 2, 80);

const duration = (min: number, max: number) =>
  z
    .number()
    .int(localized({ pt: 'Use minutos inteiros.', en: 'Use whole minutes.' }))
    .min(
      min,
      localized({ pt: `A duração mínima é de ${min} minutos.`, en: `The minimum duration is ${min} minutes.` }),
    )
    .max(
      max,
      localized({ pt: `A duração máxima é de ${max} minutos.`, en: `The maximum duration is ${max} minutes.` }),
    )
    .multipleOf(5, localized({ pt: 'Use múltiplos de 5 minutos.', en: 'Use multiples of 5 minutes.' }));

const nonEmpty = <T extends Record<string, unknown>>(data: T) =>
  Object.values(data).some((value) => value !== undefined);
const nonEmptyIssue = localized({
  pt: 'Envie pelo menos um campo para alterar.',
  en: 'Send at least one field to update.',
});

export const offerParams = z.strictObject({ id: uuidParam, examTypeId: uuidParam });

const specialtyFields = {
  name: catalogName.openapi({ example: 'Cardiologia' }),
  council: z
    .string()
    .trim()
    .toUpperCase()
    .regex(
      /^[A-Z]{3,10}$/,
      localized({
        pt: 'Use a sigla do conselho, de 3 a 10 letras.',
        en: 'Use the council acronym, from 3 to 10 letters.',
      }),
    )
    .openapi({ description: 'Conselho profissional da especialidade.', example: 'CRM' }),
  appointmentDurationMin: duration(10, 240).openapi({ description: 'Duração padrão da consulta.', example: 30 }),
};

const specialtyTranslations = translationsInput({ name: specialtyFields.name }, { name: 'Cardiology' });

export const createSpecialtySchema = registry.register(
  'CreateSpecialtyRequest',
  z.strictObject({
    ...specialtyFields,
    appointmentDurationMin: specialtyFields.appointmentDurationMin.default(30),
    translations: specialtyTranslations,
  }),
);

export const updateSpecialtySchema = registry.register(
  'UpdateSpecialtyRequest',
  z
    .strictObject({
      name: specialtyFields.name.optional(),
      council: specialtyFields.council.optional(),
      appointmentDurationMin: specialtyFields.appointmentDurationMin.optional(),
      isActive: z.boolean().optional(),
      translations: specialtyTranslations,
    })
    .refine(nonEmpty, nonEmptyIssue),
);

export const specialtySchema = registry.register(
  'Specialty',
  z.object({ id: z.uuid(), ...specialtyFields, isActive: z.boolean() }),
);

export const adminSpecialtySchema = registry.register(
  'AdminSpecialty',
  specialtySchema.extend(translationDetails(['name'], { name: 'Cardiology' })),
);

const unitHourSchema = endsAfterStart(
  z.strictObject({
    weekday,
    openMin: startMinute.openapi({ description: 'Abertura, em minutos desde 00:00.', example: 480 }),
    closeMin: endMinute.openapi({ description: 'Fechamento, em minutos desde 00:00.', example: 1080 }),
  }),
  'openMin',
  'closeMin',
  { pt: 'O fechamento precisa ser depois da abertura.', en: 'Closing time must be after opening time.' },
);

const unitHours = weekList(unitHourSchema)
  .max(7)
  .openapi({ description: 'Horário de cada dia em que a unidade abre; dias ausentes ficam fechados.' });

const unitFields = {
  name: catalogName.openapi({ example: 'Unidade Central' }),
  address: boundedText({ pt: 'O endereço', en: 'The address' }, 5, 200).openapi({ example: 'Rua das Flores, 123 - Centro' }),
  phone: phoneNumber.openapi({ example: '(11) 3333-4444' }),
  hours: unitHours,
};

const unitTranslations = translationsInput({ name: unitFields.name }, { name: 'Central Unit' });

export const createUnitSchema = registry.register(
  'CreateUnitRequest',
  z.strictObject({ ...unitFields, hours: unitFields.hours.default([]), translations: unitTranslations }),
);

export const updateUnitSchema = registry.register(
  'UpdateUnitRequest',
  z
    .strictObject({
      name: unitFields.name.optional(),
      address: unitFields.address.optional(),
      phone: unitFields.phone.optional(),
      hours: unitFields.hours.optional(),
      isActive: z.boolean().optional(),
      translations: unitTranslations,
    })
    .refine(nonEmpty, nonEmptyIssue),
);

export const unitSchema = registry.register(
  'Unit',
  z.object({
    id: z.uuid(),
    name: z.string(),
    address: z.string(),
    phone: z.string().openapi({ example: '+551133334444' }),
    isActive: z.boolean(),
    hours: z.array(z.object({ weekday: z.int(), openMin: z.int(), closeMin: z.int() })),
  }),
);

export const adminUnitSchema = registry.register(
  'AdminUnit',
  unitSchema.extend(translationDetails(['name'], { name: 'Central Unit' })),
);

const examTypeFields = {
  code: z
    .string()
    .trim()
    .regex(
      /^[a-z][a-z0-9_]{1,39}$/,
      localized({
        pt: 'Use letras minúsculas, números e _, começando por letra.',
        en: 'Use lowercase letters, numbers and _, starting with a letter.',
      }),
    )
    .openapi({ description: 'Código estável, usado na integração com o laboratório.', example: 'hemograma' }),
  name: catalogName.openapi({ example: 'Hemograma' }),
  kind: z.enum(examKinds).openapi({ description: '`lab` para exames laboratoriais, `imaging` para imagem.' }),
  durationMin: duration(5, 240).openapi({ example: 15 }),
  preparationNotes: boundedText({ pt: 'O texto das orientações', en: 'The instructions text' }, 0, 1000, { multiline: true })
    .nullable()
    .openapi({ example: 'Jejum de 8 horas.' }),
};

const examTypeTranslations = translationsInput(
  { name: examTypeFields.name, preparationNotes: examTypeFields.preparationNotes },
  { name: 'Blood glucose', preparationNotes: '8-hour fast.' },
);

export const createExamTypeSchema = registry.register(
  'CreateExamTypeRequest',
  z.strictObject({
    ...examTypeFields,
    preparationNotes: examTypeFields.preparationNotes.default(null),
    translations: examTypeTranslations,
  }),
);

export const updateExamTypeSchema = registry.register(
  'UpdateExamTypeRequest',
  z
    .strictObject({
      code: examTypeFields.code.optional(),
      name: examTypeFields.name.optional(),
      kind: examTypeFields.kind.optional(),
      durationMin: examTypeFields.durationMin.optional(),
      preparationNotes: examTypeFields.preparationNotes.optional(),
      isActive: z.boolean().optional(),
      translations: examTypeTranslations,
    })
    .refine(nonEmpty, nonEmptyIssue),
);

export const examTypeSchema = registry.register(
  'ExamType',
  z.object({ id: z.uuid(), ...examTypeFields, isActive: z.boolean() }),
);

export const inReaderLanguage =
  'no idioma da requisição (`Accept-Language`): a tradução revisada quando existe, senão o texto original';

export const readerName = (example: string) =>
  z.string().openapi({ description: `Nome ${inReaderLanguage}.`, example });

export const readerExamType = examTypeSchema
  .pick({ id: true, kind: true })
  .extend({ name: readerName('Hemograma') });

export const adminExamTypeSchema = registry.register(
  'AdminExamType',
  examTypeSchema.extend(
    translationDetails(['name', 'preparationNotes'], { name: 'Blood glucose', preparationNotes: '8-hour fast.' }),
  ),
);

export const saveOfferSchema = registry.register(
  'SaveExamOfferRequest',
  z.strictObject({
    capacityPerSlot: z
      .number()
      .int()
      .min(1, localized({ pt: 'A capacidade mínima é 1.', en: 'The minimum capacity is 1.' }))
      .max(50, localized({ pt: 'A capacidade máxima é 50.', en: 'The maximum capacity is 50.' }))
      .openapi({ description: 'Quantos exames iguais a unidade faz ao mesmo tempo.', example: 3 }),
    isActive: z.boolean().default(true),
  }),
);

export const examOfferSchema = registry.register(
  'ExamOffer',
  z.object({
    examTypeId: z.uuid(),
    examTypeName: z.string().openapi({ example: 'Hemograma' }),
    capacityPerSlot: z.number().int(),
    isActive: z.boolean(),
  }),
);

const activeLimitField = (description: string) =>
  z.number().int().min(1).max(MAX_ACTIVE_LIMIT).openapi({ description, example: DEFAULT_ACTIVE_LIMIT });

const policyFields = {
  appointmentLateWindowHours: z.number().int().min(0).max(168).openapi({
    description: 'Antecedência, em horas, abaixo da qual cancelar uma consulta é tardio e reagendar é bloqueado.',
    example: 24,
  }),
  examLateWindowHours: z.number().int().min(0).max(168).openapi({ description: 'O mesmo, para exames.', example: 2 }),
  maxReschedules: z
    .number()
    .int()
    .min(0)
    .max(10)
    .openapi({ description: 'Reagendamentos por agendamento.', example: 2 }),
  bookingHorizonDays: z
    .number()
    .int()
    .min(1)
    .max(MAX_BOOKING_HORIZON_DAYS)
    .openapi({ description: 'Até quantos dias à frente se agenda.', example: 60 }),
  minLeadMinutes: z
    .number()
    .int()
    .min(0)
    .max(10080)
    .openapi({ description: 'Antecedência mínima, em minutos, para agendar.', example: 60 }),
  maxActiveBookings: activeLimitField(
    'Agendamentos ativos futuros (pendentes ou confirmados) que cada paciente pode ter ao mesmo tempo, somando consultas e exames.',
  ),
  maxActiveAppointments: activeLimitField('Consultas ativas futuras que cada paciente pode ter ao mesmo tempo.'),
  maxActiveExams: activeLimitField('Exames ativos futuros que cada paciente pode ter ao mesmo tempo.'),
  reminderLeadHours: z.number().int().min(1).max(168).openapi({
    description: 'Antecedência, em horas, do e-mail de lembrete enviado para agendamentos confirmados.',
    example: 24,
  }),
  autoCompleteAfterHours: z.number().int().min(1).max(720).openapi({
    description:
      'Horas após o início de uma consulta confirmada sem registro de desfecho para a rotina concluí-la automaticamente.',
    example: 72,
  }),
  notificationRetentionDays: z.number().int().min(7).max(730).openapi({
    description: 'Dias em que as notificações são mantidas antes de serem apagadas pela rotina de limpeza.',
    example: 90,
  }),
  auditRetentionDays: z.number().int().min(30).max(1825).openapi({
    description: 'Dias em que os registros de auditoria são mantidos antes de serem apagados pela rotina de limpeza.',
    example: 180,
  }),
  maxDoctorSpecialties: z.number().int().min(1).max(MAX_DOCTOR_SPECIALTIES).openapi({
    description:
      'Quantas especialidades cada médico pode ter. Baixar o limite não tira especialidades de ninguém: só impede que um médico acima dele ganhe novas.',
    example: DEFAULT_DOCTOR_SPECIALTIES,
  }),
};

export const policyInputSchema = registry.register(
  'UpdatePolicyRequest',
  z.strictObject(policyFields).partial({
    reminderLeadHours: true,
    autoCompleteAfterHours: true,
    notificationRetentionDays: true,
    auditRetentionDays: true,
    maxDoctorSpecialties: true,
  }),
);
export const policySchema = registry.register('Policy', z.object({ ...policyFields, updatedAt: z.iso.datetime() }));

export const unitsQuery = z.strictObject({
  examTypeId: uuidParam.optional().openapi({ description: 'Só unidades que oferecem o exame.' }),
});

export const catalogPageQuery = paginationQuery.extend({
  search: searchText.openapi({
    description: 'Parte do nome em qualquer idioma (original ou tradução revisada), sem distinguir acentos nem maiúsculas.',
    example: 'cardio',
  }),
});

export const specialtyPageSchema = paginatedSchema(adminSpecialtySchema);
export const unitPageSchema = paginatedSchema(adminUnitSchema);
export const examTypePageSchema = paginatedSchema(adminExamTypeSchema);

export type CreateSpecialtyInput = z.infer<typeof createSpecialtySchema>;
export type UpdateSpecialtyInput = z.infer<typeof updateSpecialtySchema>;
export type Specialty = z.infer<typeof specialtySchema>;
export type AdminSpecialty = z.infer<typeof adminSpecialtySchema>;
export type CreateUnitInput = z.infer<typeof createUnitSchema>;
export type UpdateUnitInput = z.infer<typeof updateUnitSchema>;
export type Unit = z.infer<typeof unitSchema>;
export type AdminUnit = z.infer<typeof adminUnitSchema>;
export type CreateExamTypeInput = z.infer<typeof createExamTypeSchema>;
export type UpdateExamTypeInput = z.infer<typeof updateExamTypeSchema>;
export type ExamType = z.infer<typeof examTypeSchema>;
export type AdminExamType = z.infer<typeof adminExamTypeSchema>;
export type CatalogPageQuery = z.infer<typeof catalogPageQuery>;
export type SaveOfferInput = z.infer<typeof saveOfferSchema>;
export type ExamOffer = z.infer<typeof examOfferSchema>;
export type PolicyInput = z.infer<typeof policyInputSchema>;
export type Policy = z.infer<typeof policySchema>;
