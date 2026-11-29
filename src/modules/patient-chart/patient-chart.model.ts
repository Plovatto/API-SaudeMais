import '../../docs/zod-extend.js';
import { z } from 'zod';
import { bookingStatuses } from '../../database/schema/bookings.js';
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
export const TIMELINE_PAGE = 10;
export const METRIC_SERIES = 12;
export const MAX_CURSOR_LENGTH = 200;

export const timelineTypes = ['appointment', 'exam', 'result', 'metric', 'clinical_note', 'exam_request', 'follow_up'] as const;

export const timelineQuery = z.strictObject({
  cursor: z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/)
    .max(MAX_CURSOR_LENGTH)
    .optional()
    .openapi({
      description: 'O `nextCursor` da resposta anterior, para buscar os registros mais antigos. Valor opaco.',
      example: 'WyIyMDI2LTExLTEwVDEzOjAwOjAwLjAwMDAwMFoiLCJhcHBvaW50bWVudCIsIjAxOWEiXQ',
    }),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(TIMELINE_PAGE)
    .default(TIMELINE_PAGE)
    .openapi({ description: `Quantos registros por resposta, de 1 a ${TIMELINE_PAGE}.`, example: TIMELINE_PAGE }),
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

const entryBase = <T extends (typeof timelineTypes)[number]>(type: T, description: string) =>
  z.object({
    type: z.literal(type).openapi({ description }),
    id: z.string().openapi({
      description: 'Identificador do registro, único dentro do tipo.',
      example: '019a8f2e-7c41-7d2a-9b1e-3f5a6c7d8e9f',
    }),
    at: z.iso.datetime().openapi({ description: 'Momento que ordena a linha do tempo.' }),
  });

const appointmentEntry = entryBase('appointment', 'Consulta com qualquer médico da clínica, no horário marcado.').extend({
  status: z.enum(bookingStatuses).openapi({
    description: 'Situação da consulta. Pedido pendente cujo horário já chegou aparece como `expired`.',
    example: 'completed',
  }),
  visitType: appointmentSchema.shape.visitType,
  specialty: z.object({ id: z.uuid(), name: readerName('Cardiologia') }),
  doctor: person.openapi({ example: { id: '019a8f2e-7c41-7d2a-9b1e-3f5a6c7d8e9f', fullName: 'Dr. Carlos Mendes' } }),
  own: z.boolean().openapi({ description: 'Se a consulta é com o médico logado.', example: true }),
  attendanceConfirmedAt,
  cancellation: cancellationSchema.openapi({
    description: 'Dados do cancelamento, só nas consultas do médico logado; nulo nas demais e enquanto não foi cancelada.',
  }),
});

const examEntry = entryBase('exam', 'Exame agendado, no horário marcado.').extend({
  status: z.enum(bookingStatuses).openapi({ example: 'completed' }),
  examType: readerExamType,
  unit: z.object({ id: z.uuid(), name: readerName('Unidade Central') }),
  hasResult: z.boolean().openapi({ description: 'Se o laboratório já publicou o resultado.', example: true }),
});

const resultEntry = entryBase(
  'result',
  'Chegada de uma versão de resultado de exame, sem o conteúdo; os valores ficam na rota de resultados.',
).extend({
  examId: z.uuid().openapi({ description: 'O exame do resultado.' }),
  examType: readerExamType,
  version: z.int().positive().openapi({ example: 1 }),
  amended: z.boolean().openapi({ description: 'Se a versão retifica uma anterior.', example: false }),
});

const metricEntry = entryBase('metric', 'Medidas registradas ao concluir uma consulta.').extend({
  appointmentId: z.uuid().openapi({ description: 'A consulta em que as medidas foram registradas.' }),
  systolic: metricFields.systolic.nullable(),
  diastolic: metricFields.diastolic.nullable(),
  weightKg: metricFields.weightKg.nullable(),
});

const visitAuthor = {
  appointmentId: z.uuid().openapi({ description: 'A consulta em que o registro foi feito.' }),
  doctor: person.openapi({
    description: 'Médico que atendeu e fez o registro.',
    example: { id: '019a8f2e-7c41-7d2a-9b1e-3f5a6c7d8e9f', fullName: 'Dr. Carlos Mendes' },
  }),
  own: z.boolean().openapi({ description: 'Se o registro é do médico logado.', example: false }),
};

const clinicalNoteEntry = entryBase(
  'clinical_note',
  'Evolução clínica registrada na consulta, com os campos privados que só médicos com vínculo veem.',
).extend({
  ...visitAuthor,
  specialty: z.object({ id: z.uuid(), name: readerName('Cardiologia') }),
  chiefComplaint: freeNote('Queixa principal.'),
  findings: freeNote('Achados.'),
  plan: freeNote('Conduta.'),
  patientInstructions: freeNote('Orientações ao paciente.'),
  updatedAt: z.iso.datetime().openapi({ description: 'Última edição da evolução.' }),
});

const examRequestEntry = entryBase('exam_request', 'Exame pedido ao paciente numa consulta.').extend({
  ...visitAuthor,
  examType: readerExamType,
  note: freeNote('Observação do médico.'),
  status: requestStatus,
  fulfilledExamId: z.uuid().nullable().openapi({
    description: 'O exame agendado que atende o pedido; nulo enquanto está em aberto.',
  }),
});

const followUpEntry = entryBase('follow_up', 'Retorno sugerido ao paciente numa consulta.').extend({
  ...visitAuthor,
  specialty: z.object({ id: z.uuid(), name: readerName('Cardiologia') }),
  dueOn: z.iso.date().openapi({ description: 'Data limite sugerida para o retorno.', example: '2026-12-20' }),
  note: freeNote('Observação do médico.'),
  status: requestStatus,
  fulfilledAppointmentId: z.uuid().nullable().openapi({
    description: 'A consulta de retorno agendada; nula enquanto está em aberto.',
  }),
});

export const timelineEntrySchema = registry.register(
  'PatientTimelineEntry',
  z.discriminatedUnion('type', [
    appointmentEntry,
    examEntry,
    resultEntry,
    metricEntry,
    clinicalNoteEntry,
    examRequestEntry,
    followUpEntry,
  ]),
);

export const timelinePageSchema = registry.register(
  'PatientTimelinePage',
  z.object({
    items: z.array(timelineEntrySchema),
    nextCursor: z.string().nullable().openapi({
      description: 'Envie em `cursor` para buscar os registros seguintes. Nulo quando não há mais.',
    }),
  }),
);

export type TimelineType = (typeof timelineTypes)[number];
export type TimelineQuery = z.infer<typeof timelineQuery>;
export type PatientSummary = z.infer<typeof patientSummarySchema>;
export type TimelineEntry = z.infer<typeof timelineEntrySchema>;
export type TimelinePage = z.infer<typeof timelinePageSchema>;
export type EntryOf<T extends TimelineType> = Extract<TimelineEntry, { type: T }>;
