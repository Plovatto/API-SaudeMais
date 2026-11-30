import '../../docs/zod-extend.js';
import { z } from 'zod';
import { bookingStatuses } from '../../database/schema/bookings.js';
import { clinicalDocumentKinds } from '../../database/schema/clinical-documents.js';
import { sexes } from '../../database/schema/users.js';
import { countSchema, nullableRef } from '../../docs/common-schemas.js';
import { registry } from '../../docs/registry.js';
import {
  appointmentSchema,
  attendanceConfirmedAt,
  cancellationSchema,
  metricFields,
  person,
} from '../appointments/appointments.model.js';
import { readerExamType, readerName } from '../catalog/catalog.model.js';
import { maskedCpf } from '../users/user.model.js';
import { freeNote, requestStatus } from '../visit-records/visit-records.model.js';
import { bloodPressureSchema, weightSchema } from '../patient-bookings/patient-bookings.model.js';

export const CARE_LINK_DAYS = 30;
export const CHART_PAGE = 10;
export const METRIC_SERIES = 12;
export const MAX_CURSOR_LENGTH = 200;

export const encounterFilters = ['all', 'mine', 'specialties'] as const;
export const examProgress = ['requested', 'scheduled', 'resulted'] as const;
export const examFilters = ['all', ...examProgress] as const;

const pageQuery = z.strictObject({
  cursor: z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/)
    .max(MAX_CURSOR_LENGTH)
    .optional()
    .openapi({
      description: 'O `nextCursor` da resposta anterior, para buscar os itens mais antigos. Valor opaco.',
      example: 'WyIyMDI2LTExLTEwVDEzOjAwOjAwLjAwMDAwMFoiLCIwMTlhOGYyZSJd',
    }),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(CHART_PAGE)
    .default(CHART_PAGE)
    .openapi({ description: `Quantos itens por resposta, de 1 a ${CHART_PAGE}.`, example: CHART_PAGE }),
});

export const encountersQuery = pageQuery.extend({
  filter: z.enum(encounterFilters).default('all').openapi({
    description:
      'Quais atendimentos: todos (`all`), só as consultas com o médico logado (`mine`) ou só as consultas nas especialidades dele (`specialties`). Os filtros `mine` e `specialties` deixam de fora os exames.',
    example: 'all',
  }),
});

export const examsQuery = pageQuery.extend({
  status: z.enum(examFilters).default('all').openapi({
    description:
      'Filtra pela etapa: pedido em aberto (`requested`), agendado ou realizado sem resultado (`scheduled`) ou com resultado (`resulted`).',
    example: 'all',
  }),
});

const series = <T extends z.ZodType>(item: T, description: string) =>
  z.array(item).openapi({ description: `${description} Até ${METRIC_SERIES} medidas, da mais antiga para a mais recente.` });

export const patientSummarySchema = registry.register(
  'DoctorPatientSummary',
  z.object({
    patient: person.extend({
      age: z.int().nonnegative().nullable().openapi({
        description: 'Idade em anos completos hoje, no fuso de São Paulo; nula sem data de nascimento.',
        example: 35,
      }),
      sex: z.enum(sexes).nullable().openapi({
        description: 'Sexo clínico: `female`, `male` ou `intersex`; nulo enquanto o paciente não informou.',
        example: 'female',
      }),
      cpf: maskedCpf,
      phone: z.string().nullable().openapi({ example: '+5511987654321' }),
      email: z.string().openapi({ example: 'ana.silva@email.com' }),
    }),
    counts: z
      .object({
        completed: countSchema('Consultas concluídas com qualquer médico da clínica.', 6),
        noShow: countSchema('Faltas registradas com qualquer médico da clínica.', 1),
        upcoming: countSchema('Consultas pendentes ou confirmadas que ainda não começaram.', 1),
        awaitingRecord: countSchema(
          'Consultas confirmadas cujo horário já passou e que ainda não foram concluídas nem marcadas como falta, inclusive as em atendimento.',
          0,
        ),
      })
      .openapi({ description: 'Totais das consultas do paciente na clínica.' }),
    metrics: z
      .object({
        bloodPressure: nullableRef(bloodPressureSchema).openapi({ description: 'A pressão mais recente; nula sem registro.' }),
        weight: nullableRef(weightSchema).openapi({ description: 'O peso mais recente; nulo sem registro.' }),
      })
      .openapi({ description: 'As medidas mais recentes registradas nas consultas.' }),
    series: z
      .object({
        bloodPressure: series(bloodPressureSchema, 'Pressões registradas nas consultas, para o gráfico de evolução.'),
        weight: series(weightSchema, 'Pesos registrados nas consultas, para o gráfico de evolução.'),
      })
      .openapi({ description: 'Séries de medidas para os gráficos de tendência.' }),
  }),
);

const doctorExample = { id: '019a8f2e-7c41-7d2a-9b1e-3f5a6c7d8e9f', fullName: 'Dr. Carlos Mendes' };
const specialty = z.object({ id: z.uuid(), name: readerName('Cardiologia') });
const unit = z.object({ id: z.uuid(), name: readerName('Unidade Central') });
const nextCursor = z.string().nullable().openapi({
  description: 'Envie em `cursor` para buscar os itens seguintes. Nulo quando não há mais.',
});

const resultArrival = z
  .object({
    version: z.int().positive().openapi({ example: 1 }),
    amended: z.boolean().openapi({ description: 'Se a versão atual retifica uma anterior.', example: false }),
    receivedAt: z.iso.datetime().openapi({ description: 'Quando a versão atual chegou do laboratório.' }),
  })
  .nullable()
  .openapi({
    description:
      'A versão atual do resultado, sem os valores, que seguem a regra de `GET /api/doctor/patients/{patientId}/exam-results`; nulo sem resultado.',
  });

const encounterNote = z
  .object({
    chiefComplaint: freeNote('Queixa principal.'),
    findings: freeNote('Achados.'),
    plan: freeNote('Conduta.'),
    patientInstructions: freeNote('Orientações ao paciente.'),
    assessment: freeNote('Avaliação.'),
    edited: z.boolean().openapi({ description: 'Se a evolução foi editada depois de gravada.' }),
    updatedAt: z.iso.datetime().openapi({ description: 'Última edição da evolução.' }),
  })
  .nullable()
  .openapi({ description: 'Evolução clínica (SOAP) registrada na consulta; nula sem registro ou com `restricted`.' });

const encounterExamRequest = z.object({
  id: z.uuid(),
  examType: readerExamType,
  note: freeNote('Observação do médico.'),
  status: requestStatus,
  fulfilledExamId: z.uuid().nullable().openapi({
    description: 'O exame agendado que atende o pedido; nulo enquanto está em aberto.',
  }),
});

const encounterFollowUp = z
  .object({
    specialty,
    dueOn: z.iso.date().openapi({ description: 'Data limite sugerida para o retorno.', example: '2026-12-20' }),
    note: freeNote('Observação do médico.'),
    status: requestStatus,
    fulfilledAppointmentId: z.uuid().nullable().openapi({
      description: 'A consulta de retorno agendada; nula enquanto está em aberto.',
    }),
  })
  .nullable()
  .openapi({ description: 'Retorno sugerido na consulta; nulo sem sugestão ou com `restricted`.' });

const encounterDocument = z.object({
  id: z.uuid(),
  kind: z.enum(clinicalDocumentKinds).openapi({ example: 'prescription' }),
  issuedAt: z.iso.datetime(),
  revoked: z.boolean().openapi({ description: 'Se o documento foi revogado.', example: false }),
});

const appointmentEncounter = z.object({
  kind: z.literal('appointment').openapi({ description: 'Consulta com qualquer médico da clínica.' }),
  id: z.uuid().openapi({ description: 'A consulta.' }),
  at: z.iso.datetime().openapi({ description: 'Horário marcado, que ordena a lista.' }),
  status: z.enum(bookingStatuses).openapi({
    description: 'Situação da consulta. Pedido pendente cujo horário já chegou aparece como `expired`.',
    example: 'completed',
  }),
  visitType: appointmentSchema.shape.visitType,
  specialty,
  doctor: person.openapi({ example: doctorExample }),
  own: z.boolean().openapi({ description: 'Se a consulta é com o médico logado.', example: true }),
  attendanceConfirmedAt,
  cancellation: cancellationSchema.openapi({
    description: 'Dados do cancelamento, só nas consultas do médico logado; nulo nas demais e enquanto não foi cancelada.',
  }),
  restricted: z.boolean().openapi({
    description:
      'Verdadeiro quando a consulta é de outro médico e o médico logado não atendeu o paciente nos últimos 30 dias: a evolução, os pedidos de exame e o retorno vêm vazios, sem revelar se existem.',
    example: false,
  }),
  note: encounterNote,
  examRequests: z.array(encounterExamRequest).openapi({ description: 'Exames pedidos na consulta.' }),
  followUp: encounterFollowUp,
  documents: z.array(encounterDocument).openapi({
    description: 'Documentos emitidos na consulta, sem o conteúdo; só nas consultas do médico logado.',
  }),
  metrics: z
    .object({
      systolic: metricFields.systolic.nullable(),
      diastolic: metricFields.diastolic.nullable(),
      weightKg: metricFields.weightKg.nullable(),
      recordedAt: z.iso.datetime(),
    })
    .nullable()
    .openapi({ description: 'Medidas registradas ao concluir a consulta; nulas sem registro.' }),
});

const examEncounter = z.object({
  kind: z.literal('exam').openapi({ description: 'Exame agendado numa unidade.' }),
  id: z.uuid().openapi({ description: 'O exame.' }),
  at: z.iso.datetime().openapi({ description: 'Horário marcado, que ordena a lista.' }),
  status: z.enum(bookingStatuses).openapi({ example: 'completed' }),
  examType: readerExamType,
  unit,
  result: resultArrival,
});

export const encounterSchema = registry.register(
  'PatientEncounter',
  z.discriminatedUnion('kind', [appointmentEncounter, examEncounter]),
);

export const encounterPageSchema = registry.register(
  'PatientEncounterPage',
  z.object({ items: z.array(encounterSchema), nextCursor }),
);

export const chartExamSchema = registry.register(
  'PatientChartExam',
  z.object({
    id: z.uuid().openapi({ description: 'O pedido de exame ou, sem pedido, o exame agendado.' }),
    at: z.iso.datetime().openapi({
      description: 'Momento que ordena a lista: quando o exame foi pedido ou, sem pedido, o horário do exame.',
    }),
    progress: z.enum(examProgress).openapi({
      description:
        'Etapa: pedido em aberto (`requested`, também quando o exame que o atendia foi cancelado), agendado ou realizado sem resultado (`scheduled`) ou com resultado (`resulted`).',
      example: 'resulted',
    }),
    examType: readerExamType,
    request: z
      .object({
        appointmentId: z.uuid().openapi({ description: 'A consulta em que o exame foi pedido.' }),
        doctor: person.openapi({ description: 'Médico que pediu o exame.', example: doctorExample }),
        own: z.boolean().openapi({ description: 'Se o pedido é do médico logado.', example: true }),
        note: freeNote('Observação do médico.'),
      })
      .nullable()
      .openapi({ description: 'O pedido; nulo para exames agendados sem pedido.' }),
    booking: z
      .object({
        id: z.uuid(),
        startsAt: z.iso.datetime(),
        status: z.enum(bookingStatuses).openapi({ example: 'completed' }),
        unit,
      })
      .nullable()
      .openapi({ description: 'O exame agendado; nulo enquanto o pedido está em aberto.' }),
    result: resultArrival,
  }),
);

export const chartExamPageSchema = registry.register(
  'PatientChartExamPage',
  z.object({ items: z.array(chartExamSchema), nextCursor }),
);

export type EncounterFilter = (typeof encounterFilters)[number];
export type ExamFilter = (typeof examFilters)[number];
export type EncountersQuery = z.infer<typeof encountersQuery>;
export type ExamsQuery = z.infer<typeof examsQuery>;
export type PatientSummary = z.infer<typeof patientSummarySchema>;
export type Encounter = z.infer<typeof encounterSchema>;
export type EncounterOf<K extends Encounter['kind']> = Extract<Encounter, { kind: K }>;
export type EncounterPage = z.infer<typeof encounterPageSchema>;
export type ChartExam = z.infer<typeof chartExamSchema>;
export type ChartExamPage = z.infer<typeof chartExamPageSchema>;
