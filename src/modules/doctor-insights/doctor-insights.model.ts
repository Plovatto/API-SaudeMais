import '../../docs/zod-extend.js';
import { z } from 'zod';
import { countSchema } from '../../docs/common-schemas.js';
import { registry } from '../../docs/registry.js';
import { localized } from '../../lib/messages.js';

export const insightPeriods = ['7', '30', '90'] as const;

export const insightsQuery = z.strictObject({
  days: z
    .enum(insightPeriods, localized({ pt: 'Escolha 7, 30 ou 90 dias.', en: 'Choose 7, 30 or 90 days.' }))
    .default('30')
    .openapi({ description: 'Tamanho do período em dias, terminando ontem no fuso de São Paulo.', example: '30' }),
});

const rate = (description: string, example: number | null) =>
  z.number().min(0).max(1).nullable().openapi({ description: `${description} De 0 a 1; nula sem base.`, example });

const countsShape = {
  total: countSchema('Consultas que começam no período, menos os pedidos não confirmados a tempo.', 40),
  completed: countSchema('Consultas concluídas.', 31),
  noShow: countSchema('Faltas registradas.', 3),
  awaitingRecord: countSchema(
    'Consultas confirmadas que já passaram e ainda aguardam o médico concluir ou registrar a falta; não contam como atendidas nem entram nas taxas.',
    1,
  ),
  cancelled: countSchema('Consultas canceladas por qualquer pessoa.', 6),
  booked: countSchema('Horários ocupados: consultas não canceladas e não expiradas.', 34),
  offered: countSchema(
    'Horários oferecidos pela agenda semanal atual, sem os dias de folga e respeitando o horário da unidade.',
    48,
  ),
  medianConfirmHours: z.number().nonnegative().nullable().openapi({
    description: 'Mediana, em horas, entre o pedido e a confirmação das consultas; nula sem confirmações.',
    example: 5.5,
  }),
  newPatients: countSchema('Pacientes cuja primeira consulta concluída com o médico caiu no período.', 9),
  returningPatients: countSchema('Pacientes com consulta concluída no período que já tinham sido atendidos antes.', 20),
};

const totalsSchema = z
  .object({
    ...countsShape,
    cancelledByPatient: countSchema('Canceladas pelo paciente.', 4),
    cancelledByDoctor: countSchema('Canceladas pelo médico.', 2),
    noShowRate: rate('Faltas sobre concluídas mais faltas.', 0.088),
    cancellationRate: rate('Canceladas sobre o total.', 0.15),
    patientCancellationRate: rate('Canceladas pelo paciente sobre o total.', 0.1),
    doctorCancellationRate: rate('Canceladas pelo médico sobre o total.', 0.05),
    occupancyRate: rate('Horários ocupados sobre oferecidos, no máximo 1.', 0.708),
  })
  .openapi({ description: 'Totais e taxas de um período.' });

const periodSchema = z.object({
  from: z.iso.date().openapi({ description: 'Primeiro dia, no fuso de São Paulo.', example: '2026-10-21' }),
  to: z.iso.date().openapi({ description: 'Último dia, incluído.', example: '2026-11-19' }),
});

export const doctorInsightsSchema = registry.register(
  'DoctorInsights',
  z.object({
    period: periodSchema.extend({ days: z.int().positive().openapi({ example: 30 }) }),
    previousPeriod: periodSchema.openapi({ description: 'O período de mesmo tamanho logo antes, para as variações.' }),
    current: totalsSchema,
    previous: totalsSchema,
    series: z
      .array(z.object({ date: z.iso.date().openapi({ example: '2026-11-19' }), ...countsShape }))
      .openapi({ description: 'Um ponto por dia do período, do mais antigo para o mais recente, para os minigráficos.' }),
  }),
);

export type InsightsQuery = z.infer<typeof insightsQuery>;
export type DoctorInsights = z.infer<typeof doctorInsightsSchema>;
export type InsightTotals = DoctorInsights['current'];
export type InsightDay = DoctorInsights['series'][number];
