import '../../docs/zod-extend.js';
import { z } from 'zod';
import { countSchema } from '../../docs/common-schemas.js';
import { registry } from '../../docs/registry.js';
import { bookingKinds } from '../../database/schema/bookings.js';
import { MAX_RATING_SCORE, visitRatingTags } from '../../database/schema/visit-ratings.js';
import { readerName } from '../catalog/catalog.model.js';
import { civilDay, periodShape, withPeriodRules } from '../doctors/doctors.model.js';

export const MAX_REPORT_DAYS = 366;
export const DEFAULT_REPORT_DAYS = 30;
export const MAX_DAILY_DAYS = 62;
export const TOP_ITEMS = 5;
export const TOP_DOCTORS = 10;
export const TOP_TAGS = 3;
export const LATEST_COMMENTS = 50;

export const reportsQuery = z.strictObject({
  from: civilDay.optional().openapi({
    description: `Primeiro dia, no fuso de São Paulo. Sem ele, ${DEFAULT_REPORT_DAYS - 1} dias antes do último, que por padrão é hoje.`,
    example: '2026-10-22',
  }),
  to: civilDay.optional().openapi({
    description: 'Último dia, incluído, no fuso de São Paulo. Sem ele, hoje.',
    example: '2026-11-20',
  }),
});

export const exportMediaTypes = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
} as const;

type ExportFormat = keyof typeof exportMediaTypes;

const reportFormats = Object.keys(exportMediaTypes) as [ExportFormat, ...ExportFormat[]];

export const reportExportQuery = reportsQuery.extend({
  format: z.enum(reportFormats).openapi({
    description: 'Formato do arquivo: `pdf` para imprimir ou `xlsx` para abrir em planilha.',
    example: 'pdf',
  }),
});

export const reportPeriod = withPeriodRules(z.object(periodShape), MAX_REPORT_DAYS);

const periodSchema = z.object({
  from: z.iso.date().openapi({ description: 'Primeiro dia, no fuso de São Paulo.', example: '2026-10-22' }),
  to: z.iso.date().openapi({ description: 'Último dia, incluído.', example: '2026-11-20' }),
  granularity: z.enum(['day', 'week']).openapi({
    description: `Tamanho dos intervalos das séries: dia até ${MAX_DAILY_DAYS} dias de período, semana acima disso.`,
    example: 'day',
  }),
});

const statusTotalsShape = {
  total: countSchema('Todos os agendamentos do período.', 140),
  pending: countSchema('Pedidos a confirmar que ainda não começaram.', 6),
  confirmed: countSchema('Confirmados que ainda não começaram.', 30),
  awaitingRecord: countSchema('Confirmados que já começaram e aguardam registro.', 3),
  completed: countSchema('Concluídos.', 80),
  noShow: countSchema('Faltas registradas.', 7),
  cancelled: countSchema('Cancelados.', 12),
  expired: countSchema('Pedidos que não foram confirmados a tempo.', 2),
};

const kindTotalsSchema = z.object({
  ...statusTotalsShape,
  lateCancellations: countSchema('Cancelados pelo paciente dentro da janela de cancelamento tardio.', 4),
  cancelledBy: z
    .object({
      patient: countSchema('Cancelados pelo paciente.', 8),
      doctor: countSchema('Cancelados pelo médico.', 2),
      admin: countSchema('Cancelados por um administrador.', 1),
      system: countSchema('Cancelados pelo sistema, como ao desativar uma conta.', 1),
    })
    .openapi({ description: 'Cancelados por quem cancelou.' }),
});

const rankedSchema = z.object({
  id: z.uuid(),
  name: readerName('Cardiologia'),
  total: countSchema(
    'Agendamentos do período em qualquer situação, inclusive cancelados e não confirmados a tempo.',
    42,
  ),
});

export const adminReportSchema = registry.register(
  'AdminReport',
  z.object({
    period: periodSchema,
    appointments: kindTotalsSchema
      .extend({
        noShowRate: z.number().min(0).max(1).nullable().openapi({
          description: 'Faltas sobre concluídas mais faltas, de 0 a 1 com três casas; nulo sem nenhuma das duas.',
          example: 0.08,
        }),
      })
      .openapi({ description: 'Consultas do período, pela situação atual.' }),
    exams: kindTotalsSchema.openapi({
      description:
        'Exames do período, pela situação atual. Exames não têm pedido a confirmar nem falta, então esses totais são sempre 0; `awaitingRecord` conta os exames em andamento, que já começaram e ainda não terminaram.',
    }),
    series: z
      .array(
        z.object({
          start: z.iso.date().openapi({ description: 'Primeiro dia do intervalo.', example: '2026-10-22' }),
          ...statusTotalsShape,
        }),
      )
      .openapi({
        description:
          'Consultas e exames por intervalo, pela situação atual, do primeiro ao último dia do período, inclusive os intervalos vazios. As semanas começam no primeiro dia do período; a última pode ser mais curta.',
      }),
    topSpecialties: z.array(rankedSchema).openapi({
      description: `As ${TOP_ITEMS} especialidades com mais consultas no período, em qualquer situação (inclusive canceladas e não confirmadas a tempo), da maior para a menor; empates pelo nome.`,
    }),
    topExamTypes: z.array(rankedSchema).openapi({
      description: `Os ${TOP_ITEMS} tipos de exame com mais agendamentos no período, em qualquer situação (inclusive cancelados), do maior para o menor; empates pelo nome.`,
    }),
  }),
);

const outcomeShape = {
  total: countSchema('Agendamentos do período em qualquer situação.', 42),
  completed: countSchema('Concluídos.', 30),
  noShow: countSchema('Faltas registradas.', 4),
  cancelled: countSchema('Cancelados.', 5),
};

const shareSchema = (description: string, example: number | null) =>
  z.number().min(0).nullable().openapi({ description, example });

const averageSchema = (description: string, example: number | null) =>
  z.number().min(1).max(MAX_RATING_SCORE).nullable().openapi({ description, example });

const satisfactionShape = {
  average: averageSchema('Média das notas, com uma casa; nula sem avaliações.', 4.6),
  ratings: countSchema('Avaliações dos agendamentos do período.', 12),
  distribution: z
    .array(z.int().nonnegative())
    .length(MAX_RATING_SCORE)
    .openapi({ description: 'Avaliações por nota, de 1 a 5 estrelas, nessa ordem.', example: [0, 0, 1, 3, 8] }),
  topTags: z
    .array(
      z.object({
        tag: z.enum(visitRatingTags).openapi({ example: 'punctuality' }),
        total: countSchema('Avaliações com essa etiqueta.', 7),
      }),
    )
    .openapi({ description: `As ${TOP_TAGS} etiquetas mais marcadas, da mais para a menos; empates pela ordem fixa das etiquetas.` }),
};

const operationShape = {
  offered: countSchema(
    'Vagas oferecidas no período pela grade semanal atual, dentro do horário da unidade, sem os dias de folga.',
    120,
  ),
  booked: countSchema('Consultas do período pendentes, confirmadas, concluídas ou com falta.', 90),
  occupancy: shareSchema(
    'Consultas marcadas sobre vagas oferecidas, com três casas; passa de 1 quando a grade encolheu depois das marcações e é nula sem vagas.',
    0.75,
  ),
  completed: countSchema('Consultas concluídas.', 70),
  noShow: countSchema('Faltas registradas.', 5),
  noShowRate: shareSchema('Faltas sobre concluídas mais faltas, com três casas; nula sem nenhuma das duas.', 0.067),
  awaitingRecord: countSchema(
    'Consultas confirmadas que já começaram e aguardam o médico concluir ou registrar a falta; nunca contam como concluídas nem entram na taxa de faltas.',
    2,
  ),
  lateCancellations: countSchema('Cancelamentos tardios do paciente.', 3),
  ...satisfactionShape,
};

export const adminInsightsSchema = registry.register(
  'AdminInsights',
  z.object({
    period: periodSchema,
    heatmap: z
      .array(
        z.object({
          weekday: z.int().min(1).max(7).openapi({ description: 'Dia da semana ISO: 1 é segunda e 7 é domingo.', example: 2 }),
          hour: z.int().min(0).max(23).openapi({ description: 'Hora cheia do início, no fuso de São Paulo.', example: 9 }),
          total: countSchema('Agendamentos que começam nesse dia da semana e hora.', 12),
        }),
      )
      .openapi({
        description:
          'Agendamentos não cancelados e não expirados do período, por dia da semana e hora de início. Só aparecem as combinações com agendamentos.',
      }),
    leadTime: z
      .object({
        sameDay: countSchema('Marcados com menos de 24 horas de antecedência.', 10),
        upTo3Days: countSchema('Marcados com 24 horas a menos de 3 dias de antecedência.', 20),
        upTo7Days: countSchema('Marcados com 3 a menos de 7 dias de antecedência.', 30),
        upTo14Days: countSchema('Marcados com 7 a menos de 14 dias de antecedência.', 25),
        upTo30Days: countSchema('Marcados com 14 a menos de 30 dias de antecedência.', 15),
        over30Days: countSchema('Marcados com 30 dias ou mais de antecedência.', 5),
        medianHours: z.number().nonnegative().nullable().openapi({
          description: 'Mediana da antecedência em horas, com uma casa; nulo sem agendamentos no período.',
          example: 96.5,
        }),
      })
      .openapi({
        description:
          'Antecedência entre o pedido e o início dos agendamentos do período, em qualquer situação, em faixas.',
      }),
    doctors: z
      .array(z.object({ id: z.uuid(), name: z.string().openapi({ example: 'Dra. Ana Ferreira' }), ...outcomeShape }))
      .openapi({
        description: `Os ${TOP_DOCTORS} médicos com mais consultas no período, em qualquer situação, da maior para a menor; empates pelo nome.`,
      }),
    units: z
      .array(
        z.object({
          id: z.uuid(),
          name: readerName('Unidade Centro'),
          ...outcomeShape,
          appointments: countSchema('Consultas do período.', 30),
          exams: countSchema('Exames do período.', 12),
        }),
      )
      .openapi({
        description: 'Todas as unidades com agendamentos no período, da maior para a menor; empates pelo nome.',
      }),
    specialties: z
      .array(z.object({ id: z.uuid(), name: readerName('Cardiologia'), ...outcomeShape }))
      .openapi({
        description:
          'Todas as especialidades com consultas no período, em qualquer situação, da maior para a menor; empates pelo nome. Exames não têm especialidade e ficam de fora.',
      }),
    signups: z
      .object({
        total: countSchema('Contas criadas no período.', 18),
        series: z
          .array(
            z.object({
              start: z.iso.date().openapi({ description: 'Primeiro dia do intervalo.', example: '2026-10-22' }),
              total: countSchema('Contas criadas no intervalo.', 2),
            }),
          )
          .openapi({ description: 'Contas criadas por intervalo, com os mesmos intervalos da série do relatório.' }),
      })
      .openapi({ description: 'Contas novas no período.' }),
    reschedules: z
      .object({
        bookings: countSchema('Agendamentos do período remarcados ao menos uma vez.', 9),
        total: countSchema('Soma das remarcações desses agendamentos.', 11),
      })
      .openapi({ description: 'Remarcações dos agendamentos do período.' }),
    occupancy: z
      .object({
        offered: operationShape.offered,
        booked: operationShape.booked,
        occupancy: operationShape.occupancy,
      })
      .openapi({ description: 'Ocupação da grade de todos os médicos no período.' }),
    satisfaction: z
      .object({
        average: satisfactionShape.average,
        ratings: satisfactionShape.ratings,
        series: z
          .array(
            z.object({
              start: z.iso.date().openapi({ description: 'Primeiro dia do intervalo.', example: '2026-10-22' }),
              average: averageSchema('Média das notas dos agendamentos do intervalo; nula sem avaliações.', 4.5),
              ratings: countSchema('Avaliações dos agendamentos do intervalo.', 3),
            }),
          )
          .openapi({ description: 'Satisfação por intervalo, com os mesmos intervalos da série do relatório.' }),
      })
      .openapi({ description: 'Satisfação das consultas e exames do período, pelo início do agendamento.' }),
  }),
);

export const adminOperationsSchema = registry.register(
  'AdminOperations',
  z.object({
    period: periodSchema,
    doctors: z
      .array(z.object({ id: z.uuid(), name: z.string().openapi({ example: 'Dra. Ana Ferreira' }), ...operationShape }))
      .openapi({
        description:
          'Médicos com vagas ou consultas no período, com ocupação da grade, faltas, cancelamentos tardios e satisfação das consultas, da maior para a menor ocupação; empates pelo nome.',
      }),
    units: z
      .array(z.object({ id: z.uuid(), name: readerName('Unidade Centro'), ...operationShape }))
      .openapi({
        description:
          'Unidades com vagas ou agendamentos no período. Ocupação e faltas contam as consultas dos médicos da unidade; cancelamentos tardios e satisfação contam consultas e exames. Da maior para a menor ocupação; empates pelo nome.',
      }),
    leadTime: z
      .array(
        z.object({
          kind: z.enum(bookingKinds).openapi({ example: 'appointment' }),
          bookings: countSchema('Agendamentos do período desse tipo, em qualquer situação.', 80),
          averageHours: z.number().nonnegative().nullable().openapi({
            description: 'Antecedência média entre o pedido e o início, em horas, com uma casa; nula sem agendamentos.',
            example: 101.5,
          }),
        }),
      )
      .openapi({ description: 'Antecedência média por tipo, consultas primeiro.' }),
    satisfaction: z
      .object(satisfactionShape)
      .openapi({ description: 'Satisfação geral das consultas e exames do período.' }),
    comments: z
      .array(
        z.object({
          kind: z.enum(bookingKinds).openapi({ example: 'appointment' }),
          doctor: z.string().nullable().openapi({ description: 'Médico da consulta; nulo em exames.', example: 'Dra. Ana Ferreira' }),
          unit: readerName('Unidade Centro'),
          visitedIn: z
            .string()
            .regex(/^\d{4}-\d{2}$/)
            .openapi({
              description: 'Mês do atendimento, no fuso de São Paulo; o dia fica de fora para não identificar o paciente.',
              example: '2026-11',
            }),
          score: z.int().min(1).max(MAX_RATING_SCORE).openapi({ example: 5 }),
          comment: z.string().openapi({ description: 'Comentário, traduzido para o idioma da requisição quando preciso.', example: 'Fui muito bem atendida.' }),
        }),
      )
      .openapi({
        description: `Os ${LATEST_COMMENTS} comentários mais recentes das avaliações dos agendamentos do período, do mais novo para o mais antigo. Nunca identificam o paciente.`,
      }),
  }),
);

export function shareOf(part: number, whole: number): number | null {
  return whole === 0 ? null : Math.round((part / whole) * 1000) / 1000;
}

export function rateOf(part: number, rest: number): number | null {
  return shareOf(part, part + rest);
}

export function averageOf(points: number, count: number): number | null {
  return count === 0 ? null : Math.round((points / count) * 10) / 10;
}

export type ReportsQuery = z.infer<typeof reportsQuery>;
export type ReportExportQuery = z.infer<typeof reportExportQuery>;
export type ReportFormat = ReportExportQuery['format'];
export type AdminReport = z.infer<typeof adminReportSchema>;
export type AdminInsights = z.infer<typeof adminInsightsSchema>;
export type AdminOperations = z.infer<typeof adminOperationsSchema>;
export type OperationTotals = Omit<AdminOperations, 'comments'>;
