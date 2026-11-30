import '../../docs/zod-extend.js';
import { z } from 'zod';
import {
  allergyCategories,
  allergySeverities,
  CLINICAL_LIST_LIMITS,
  entrySources,
  medicationStatuses,
  problemStatuses,
  problemVerifications,
} from '../../database/schema/clinical-lists.js';
import { registry } from '../../docs/registry.js';
import { localized, type Message } from '../../lib/messages.js';
import { paginatedSchema, paginationQuery } from '../../lib/pagination.js';
import { uuidParam } from '../../lib/params.js';
import { boundedText } from '../../lib/text.js';
import { person } from '../appointments/appointments.model.js';
import { readerExamType, readerName } from '../catalog/catalog.model.js';
import { freeNote } from '../visit-records/visit-records.model.js';
import { icdCodeSchema } from '../icd-codes/icd-codes.model.js';
import { emptyUpdate } from './clinical-lists.messages.js';

export const LIST_PAGE_SIZE = 10;
export const SUMMARY_LIMIT = 100;
export const allergyStates = ['has_allergies', 'no_known_allergies', 'unknown'] as const;
export const allergyStatusInputs = ['no_known_allergies', 'unknown'] as const;

export const entryParams = z.strictObject({ patientId: uuidParam, id: uuidParam });

const text = (label: Message, min: number, max: number, description: string, example: string) =>
  boundedText(label, min, max).openapi({ description, example });

const optionalText = (label: Message, max: number, description: string, example: string) =>
  boundedText(label, 0, max)
    .optional()
    .openapi({ description: `${description} Texto vazio apaga o campo.`, example });

const civilDay = (description: string, example: string) =>
  z.iso
    .date(localized({ pt: 'Use uma data no formato AAAA-MM-DD.', en: 'Use a date in the YYYY-MM-DD format.' }))
    .openapi({ description: `${description} Não pode ser depois de hoje (fuso de São Paulo).`, example });

const atLeastOne = (value: Record<string, unknown>) => Object.values(value).some((field) => field !== undefined);

const allergyFields = {
  substance: text(
    { pt: 'A substância', en: 'The substance' },
    1,
    CLINICAL_LIST_LIMITS.substance,
    'Substância, alimento ou agente.',
    'Dipirona',
  ),
  category: z.enum(allergyCategories).openapi({ description: 'Tipo da alergia.', example: 'medication' }),
  severity: z.enum(allergySeverities).openapi({ description: 'Gravidade da reação.', example: 'severe' }),
  reaction: optionalText(
    { pt: 'A reação', en: 'The reaction' },
    CLINICAL_LIST_LIMITS.reaction,
    'Reação observada.',
    'Urticária e falta de ar.',
  ),
};

export const allergyInput = registry.register('AllergyInput', z.strictObject(allergyFields));

export const allergyUpdate = registry.register(
  'AllergyUpdate',
  z
    .strictObject({
      substance: allergyFields.substance.optional(),
      category: allergyFields.category.optional(),
      severity: allergyFields.severity.optional(),
      reaction: allergyFields.reaction,
    })
    .refine(atLeastOne, localized(emptyUpdate))
    .openapi({ description: 'Campos a mudar; campo ausente fica como está.' }),
);

export const allergyStatusInput = registry.register(
  'AllergyStatusInput',
  z.strictObject({
    status: z.enum(allergyStatusInputs).openapi({
      description:
        '`no_known_allergies` registra que o paciente nega alergias (só sem alergias na lista); `unknown` volta para não informado.',
      example: 'no_known_allergies',
    }),
  }),
);

const onsetOn = civilDay('Início dos sintomas ou do diagnóstico.', '2025-03-10');
const resolvedOn = civilDay('Data da resolução.', '2026-11-20');

export const problemInput = registry.register(
  'ProblemInput',
  z.strictObject({
    icdCodeId: uuidParam.openapi({ description: 'Código CID-10 de `GET /api/icd-codes`.' }),
    verification: z
      .enum(problemVerifications)
      .openapi({ description: 'Hipótese diagnóstica ou diagnóstico confirmado.', example: 'confirmed' }),
    onsetOn: onsetOn.optional(),
    originAppointmentId: uuidParam
      .optional()
      .openapi({ description: 'Consulta deste paciente com o médico logado em que o problema foi registrado.' }),
  }),
);

export const problemUpdate = registry.register(
  'ProblemUpdate',
  z
    .strictObject({
      verification: z.enum(problemVerifications).optional(),
      onsetOn: onsetOn.nullable().optional(),
      clinicalStatus: z.enum(problemStatuses).optional().openapi({
        description: 'Ativo ou resolvido. Ao resolver, `resolvedOn` vale hoje se não for enviado; ao reativar, a data sai.',
        example: 'resolved',
      }),
      resolvedOn: resolvedOn.optional(),
    })
    .refine(atLeastOne, localized(emptyUpdate))
    .openapi({ description: 'Campos a mudar; campo ausente fica como está.' }),
);

const medicationFields = {
  name: text(
    { pt: 'O nome do medicamento', en: 'The medication name' },
    1,
    CLINICAL_LIST_LIMITS.medicationName,
    'Nome do medicamento.',
    'Losartana',
  ),
  dose: optionalText({ pt: 'A dose', en: 'The dose' }, CLINICAL_LIST_LIMITS.dose, 'Dose.', '50 mg'),
  instructions: optionalText(
    { pt: 'A posologia', en: 'The instructions' },
    CLINICAL_LIST_LIMITS.instructions,
    'Frequência e modo de uso.',
    '1 comprimido pela manhã',
  ),
  startedOn: civilDay('Início do uso.', '2025-06-01').optional(),
};

export const medicationInput = registry.register('MedicationInput', z.strictObject(medicationFields));

export const medicationUpdate = registry.register(
  'MedicationUpdate',
  z
    .strictObject({
      name: medicationFields.name.optional(),
      dose: medicationFields.dose,
      instructions: medicationFields.instructions,
      startedOn: civilDay('Início do uso.', '2025-06-01').nullable().optional(),
      status: z.enum(medicationStatuses).optional().openapi({
        description: 'Em uso ou suspenso. Ao suspender, `stoppedOn` vale hoje se não for enviado; ao voltar ao uso, a data sai.',
        example: 'stopped',
      }),
      stoppedOn: civilDay('Data da suspensão.', '2026-11-20').optional(),
    })
    .refine(atLeastOne, localized(emptyUpdate))
    .openapi({ description: 'Campos a mudar; campo ausente fica como está.' }),
);

export const problemListQuery = paginationQuery.extend({
  pageSize: z.coerce.number().int().min(1).max(LIST_PAGE_SIZE).default(LIST_PAGE_SIZE),
  status: z.enum(problemStatuses).optional().openapi({ description: 'Só problemas nesta situação.' }),
});

export const medicationListQuery = paginationQuery.extend({
  pageSize: z.coerce.number().int().min(1).max(LIST_PAGE_SIZE).default(LIST_PAGE_SIZE),
  status: z.enum(medicationStatuses).optional().openapi({ description: 'Só medicamentos nesta situação.' }),
});

export const allergyListQuery = paginationQuery.extend({
  pageSize: z.coerce.number().int().min(1).max(LIST_PAGE_SIZE).default(LIST_PAGE_SIZE),
});

const doctorPerson = person.openapi({ example: { id: '019a8f2e-7c41-7d2a-9b1e-3f5a6c7d8e9f', fullName: 'Dr. Carlos Mendes' } });

const reported = {
  source: z.enum(entrySources).openapi({
    description: 'Quem registrou: o próprio paciente (relato) ou um médico.',
    example: 'patient',
  }),
  recordedBy: person.openapi({ description: 'Quem registrou.' }),
  confirmedBy: doctorPerson.nullable().openapi({
    description: 'Médico que confirmou; relatos do paciente ficam nulos até a confirmação. Registros de médico nascem confirmados.',
  }),
  confirmedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
};

export const allergySchema = registry.register(
  'Allergy',
  z.object({
    id: z.uuid(),
    substance: z.string().openapi({ description: 'Substância.', example: 'Dipirona' }),
    category: allergyFields.category,
    severity: allergyFields.severity,
    reaction: freeNote('Reação observada.'),
    ...reported,
  }),
);

export const medicationSchema = registry.register(
  'Medication',
  z.object({
    id: z.uuid(),
    name: z.string().openapi({ example: 'Losartana' }),
    dose: z.string().nullable().openapi({ example: '50 mg' }),
    instructions: freeNote('Frequência e modo de uso.'),
    startedOn: z.iso.date().nullable(),
    status: z.enum(medicationStatuses).openapi({ example: 'in_use' }),
    stoppedOn: z.iso.date().nullable(),
    ...reported,
  }),
);

export const problemSchema = registry.register(
  'Problem',
  z.object({
    id: z.uuid(),
    icd: icdCodeSchema,
    clinicalStatus: z.enum(problemStatuses).openapi({ example: 'active' }),
    resolvedOn: z.iso.date().nullable(),
    verification: z.enum(problemVerifications).openapi({ example: 'confirmed' }),
    onsetOn: z.iso.date().nullable(),
    recordedBy: doctorPerson,
    originAppointmentId: z.uuid().nullable().openapi({ description: 'Consulta em que foi registrado.' }),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  }),
);

export const allergyStateSchema = z.enum(allergyStates).openapi({
  description:
    'Situação de alergias: tem alergias na lista (`has_allergies`), nega alergias (`no_known_allergies`) ou não informado (`unknown`), diferente de uma lista vazia.',
  example: 'has_allergies',
});

const allergyBlock = z.object({
  state: allergyStateSchema,
  items: z.array(allergySchema).openapi({ description: 'Alergias, as graves primeiro.' }),
});

export const allergyPageSchema = registry.register('AllergyPage', paginatedSchema(allergySchema));
export const problemPageSchema = registry.register('ProblemPage', paginatedSchema(problemSchema));
export const medicationPageSchema = registry.register('MedicationPage', paginatedSchema(medicationSchema));
export const allergyStatusSchema = registry.register('AllergyStatus', z.object({ state: allergyStateSchema }));

const named = (example: string) => z.object({ id: z.uuid(), name: readerName(example) });

export const clinicalSummarySchema = registry.register(
  'ClinicalSummary',
  z.object({
    allergies: allergyBlock,
    problems: z
      .object({
        confirmed: z.array(problemSchema).openapi({ description: 'Problemas ativos confirmados.' }),
        hypotheses: z.array(problemSchema).openapi({ description: 'Hipóteses diagnósticas ativas.' }),
      })
      .openapi({ description: 'Problemas ativos, separados por verificação.' }),
    medications: z.array(medicationSchema).openapi({ description: 'Medicamentos em uso.' }),
    pending: z.object({
      examRequests: z
        .array(
          z.object({
            id: z.uuid(),
            appointmentId: z.uuid(),
            examType: readerExamType,
            doctor: doctorPerson,
            requestedAt: z.iso.datetime(),
            status: z.enum(['requested', 'scheduled', 'awaiting_result']).openapi({
              description: 'Em aberto, agendado ou realizado aguardando o resultado.',
              example: 'requested',
            }),
            note: freeNote('Observação do médico.'),
          }),
        )
        .openapi({ description: 'Exames pedidos que ainda não têm resultado.' }),
      followUps: z
        .array(
          z.object({
            id: z.uuid(),
            doctor: doctorPerson,
            specialty: named('Cardiologia'),
            dueOn: z.iso.date(),
            overdue: z.boolean().openapi({ description: 'Se o prazo já passou.' }),
            note: freeNote('Observação do médico.'),
          }),
        )
        .openapi({ description: 'Retornos sugeridos ainda não agendados, do prazo mais próximo.' }),
    }),
    lastVisit: z
      .object({
        appointmentId: z.uuid(),
        startsAt: z.iso.datetime(),
        doctor: doctorPerson,
        specialty: named('Cardiologia'),
        own: z.boolean(),
        note: z
          .object({
            chiefComplaint: freeNote('Queixa principal.'),
            findings: freeNote('Achados.'),
            plan: freeNote('Conduta.'),
            patientInstructions: freeNote('Orientações ao paciente.'),
            assessment: freeNote('Avaliação.'),
          })
          .nullable()
          .openapi({ description: 'Evolução; nula sem registro ou quando o médico não pode lê-la.' }),
        noteHidden: z.boolean().openapi({
          description: 'Se existe evolução que o médico logado não pode ler (regra de `GET /api/appointments/{id}/record`).',
        }),
      })
      .nullable()
      .openapi({ description: 'Última consulta concluída com qualquer médico; nula se nunca houve.' }),
  }),
);

export const patientHealthSchema = registry.register(
  'PatientHealth',
  z.object({
    allergies: allergyBlock,
    problems: z.array(problemSchema).openapi({ description: 'Problemas ativos confirmados pelos médicos.' }),
    medications: z.array(medicationSchema).openapi({ description: 'Medicamentos em uso.' }),
  }),
);

export type AllergyInput = z.infer<typeof allergyInput>;
export type AllergyUpdate = z.infer<typeof allergyUpdate>;
export type AllergyStatusInput = z.infer<typeof allergyStatusInput>;
export type ProblemInput = z.infer<typeof problemInput>;
export type ProblemUpdate = z.infer<typeof problemUpdate>;
export type MedicationInput = z.infer<typeof medicationInput>;
export type MedicationUpdate = z.infer<typeof medicationUpdate>;
export type ProblemListQuery = z.infer<typeof problemListQuery>;
export type MedicationListQuery = z.infer<typeof medicationListQuery>;
export type AllergyListQuery = z.infer<typeof allergyListQuery>;
export type Allergy = z.infer<typeof allergySchema>;
export type Medication = z.infer<typeof medicationSchema>;
export type Problem = z.infer<typeof problemSchema>;
export type AllergyState = (typeof allergyStates)[number];
export type ClinicalSummary = z.infer<typeof clinicalSummarySchema>;
export type PatientHealth = z.infer<typeof patientHealthSchema>;
