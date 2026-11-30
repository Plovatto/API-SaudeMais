import '../../docs/zod-extend.js';
import { z } from 'zod';
import { assistantActionStatuses } from '../../database/schema/assistant.js';
import { registry } from '../../docs/registry.js';
import { uuidParam } from '../../lib/params.js';
import { periodShape } from '../doctors/doctors.model.js';

export const patientScreens = [
  'patient.home',
  'patient.bookings',
  'patient.new-appointment',
  'patient.new-exam',
  'patient.health',
  'patient.profile',
  'patient.reschedule-appointment',
  'patient.reschedule-exam',
  'patient.exam-result',
] as const;

export const doctorScreens = [
  'doctor.home',
  'doctor.agenda',
  'doctor.availability',
  'doctor.profile',
  'doctor.patient',
] as const;

export const adminScreens = [
  'admin.home',
  'admin.users',
  'admin.user',
  'admin.reports',
  'admin.settings',
  'admin.audit',
  'admin.profile',
] as const;

export const assistantScreens = [...patientScreens, ...doctorScreens, ...adminScreens, 'notifications'] as const;
export type AssistantScreen = (typeof assistantScreens)[number];

export const valueFormats = ['count', 'percent', 'rating', 'hours', 'days'] as const;
export const cardTones = ['success', 'error', 'info'] as const;
export const badgeTones = ['neutral', 'info', 'success', 'warning', 'error'] as const;
export const insightTones = ['positive', 'negative', 'neutral'] as const;

const screen = z.enum(assistantScreens).openapi({
  description:
    'Chave da tela no cliente, nunca uma URL. Paciente: `patient.*`; médico: `doctor.*`; administrador: `admin.*`; todos: `notifications`. As telas de um registro (`patient.reschedule-appointment`, `patient.reschedule-exam`, `patient.exam-result`, `doctor.patient`, `admin.user`) recebem `params.id`.',
  example: 'patient.bookings',
});

const period = z.object(periodShape);
const valueFormat = z.enum(valueFormats).openapi({
  description:
    'Como mostrar o número: contagem (`count`), porcentagem de 0 a 100 (`percent`), nota de 1 a 5 (`rating`), horas (`hours`) ou dias (`days`).',
  example: 'count',
});

export const assistantButtonActionSchema = registry.register(
  'AssistantButtonAction',
  z
    .discriminatedUnion('type', [
      z.object({
        type: z.literal('navigate'),
        screen,
        params: z
          .record(z.string(), z.string())
          .optional()
          .openapi({ description: 'Parâmetros da tela, como `id`.', example: { id: '0190a5d2-7c1e-7b3a-9f4d-2e8b6c1a5f30' } }),
      }),
      z.object({
        type: z.literal('download'),
        resource: z.enum(['exam-result', 'clinical-document']).openapi({ example: 'exam-result' }),
        id: uuidParam,
      }),
      z.object({
        type: z.literal('prompt'),
        text: z.string().openapi({ description: 'Enviado como nova mensagem do usuário.', example: 'Quais horários há amanhã?' }),
      }),
      z.object({ type: z.literal('apply-period'), ...periodShape }),
    ])
    .openapi({
      description:
        'O que o botão faz: abrir uma tela (`navigate`), baixar um arquivo (`download`), enviar um texto como nova mensagem (`prompt`) ou aplicar o período na página de relatórios (`apply-period`, só em relatórios).',
    }),
);

export const assistantButtonSchema = registry.register(
  'AssistantButton',
  z.object({
    label: z.string().openapi({ example: 'Ver agendamentos' }),
    action: assistantButtonActionSchema,
  }),
);

const buttons = z.array(assistantButtonSchema);

export const assistantButtonsCardSchema = registry.register(
  'AssistantButtonsCard',
  z.object({ type: z.literal('buttons'), buttons }).openapi({ description: 'Grupo de botões de ação.' }),
);

export const assistantConfirmCardSchema = registry.register(
  'AssistantConfirmCard',
  z
    .object({
      type: z.literal('confirm'),
      actionId: z.uuid().openapi({ description: 'Ação a confirmar ou cancelar.' }),
      title: z.string().openapi({ example: 'Agendar consulta' }),
      fields: z
        .array(z.object({ label: z.string(), value: z.string() }))
        .openapi({ example: [{ label: 'Data', value: '25/11/2026 às 14:00' }] }),
      state: z.enum(assistantActionStatuses).openapi({
        description:
          'Estado atual da ação, lido na hora: pendente (`pending`), confirmada (`confirmed`), cancelada (`cancelled`), vencida (`expired`) ou com falha (`failed`).',
        example: 'pending',
      }),
    })
    .openapi({ description: 'Ação proposta pelo assistente, que só acontece quando o usuário confirma.' }),
);

export const assistantResultCardSchema = registry.register(
  'AssistantResultCard',
  z
    .object({
      type: z.literal('result'),
      tone: z.enum(cardTones).openapi({ example: 'success' }),
      title: z.string().openapi({ example: 'Consulta agendada' }),
      text: z.string().optional(),
      buttons: buttons.optional(),
    })
    .openapi({ description: 'Resultado de uma ação confirmada, cancelada ou vencida.' }),
);

export const assistantListCardSchema = registry.register(
  'AssistantListCard',
  z
    .object({
      type: z.literal('list'),
      title: z.string(),
      items: z.array(
        z.object({
          id: z.string(),
          title: z.string(),
          subtitle: z.string().optional(),
          meta: z.string().optional(),
          badge: z.object({ label: z.string(), tone: z.enum(badgeTones) }).optional(),
          buttons: buttons.optional(),
        }),
      ),
      empty: z.string().optional().openapi({ description: 'Texto para a lista vazia.' }),
    })
    .openapi({ description: 'Lista de registros, como agendamentos ou avisos.' }),
);

export const assistantMetricCardSchema = registry.register(
  'AssistantMetricCard',
  z
    .object({
      type: z.literal('metric'),
      title: z.string(),
      format: valueFormat,
      value: z.number(),
      current: period,
      previous: z.object({ ...periodShape, value: z.number() }).optional(),
      delta: z
        .object({ absolute: z.number(), percent: z.number().nullable() })
        .optional()
        .openapi({ description: 'Variação contra o período anterior; `percent` é nulo quando o anterior é zero.' }),
      better: z.enum(['up', 'down']).openapi({ description: 'Se subir é bom (`up`) ou ruim (`down`).' }),
    })
    .openapi({ description: 'Número de um período, calculado no servidor, com a comparação opcional.' }),
);

export const assistantChartCardSchema = registry.register(
  'AssistantChartCard',
  z
    .object({
      type: z.literal('chart'),
      title: z.string(),
      kind: z.enum(['line', 'bar']),
      format: valueFormat,
      series: z.array(
        z.object({ label: z.string(), points: z.array(z.object({ label: z.string(), value: z.number() })) }),
      ),
    })
    .openapi({ description: 'Gráfico de linhas ou barras.' }),
);

export const assistantTableCardSchema = registry.register(
  'AssistantTableCard',
  z
    .object({
      type: z.literal('table'),
      title: z.string(),
      columns: z.array(z.object({ key: z.string(), label: z.string(), format: valueFormat.optional() })),
      rows: z.array(z.record(z.string(), z.union([z.string(), z.number(), z.null()]))),
    })
    .openapi({ description: 'Tabela; cada linha usa as chaves de `columns`.' }),
);

export const assistantInsightsCardSchema = registry.register(
  'AssistantInsightsCard',
  z
    .object({
      type: z.literal('insights'),
      period,
      items: z.array(
        z.object({
          tone: z.enum(insightTones),
          title: z.string(),
          text: z.string(),
          prompt: z.string().openapi({ description: 'Pergunta para detalhar o ponto.' }),
        }),
      ),
    })
    .openapi({ description: 'O que mudou no período, em tópicos.' }),
);

export const assistantCardSchema = registry.register(
  'AssistantCard',
  z
    .discriminatedUnion('type', [
      assistantButtonsCardSchema,
      assistantConfirmCardSchema,
      assistantResultCardSchema,
      assistantListCardSchema,
      assistantMetricCardSchema,
      assistantChartCardSchema,
      assistantTableCardSchema,
      assistantInsightsCardSchema,
    ])
    .openapi({ description: 'Cartão mostrado junto da resposta; o tipo vem em `type`.' }),
);

export type AssistantButton = z.infer<typeof assistantButtonSchema>;
export type AssistantCard = z.infer<typeof assistantCardSchema>;
export type AssistantConfirmCard = z.infer<typeof assistantConfirmCardSchema>;
export type AssistantResultCard = z.infer<typeof assistantResultCardSchema>;

const keyOf = (value: unknown) => JSON.stringify(value);

export function mergeCards(cards: readonly AssistantCard[]): AssistantCard[] {
  const seen = new Set<string>();
  const merged: AssistantCard[] = [];
  let group: Extract<AssistantCard, { type: 'buttons' }> | null = null;
  const actions = new Set<string>();
  for (const card of cards) {
    if (card.type === 'buttons') {
      const fresh = card.buttons.filter((button) => {
        const key = keyOf(button.action);
        if (actions.has(key)) return false;
        actions.add(key);
        return true;
      });
      if (group) group.buttons.push(...fresh);
      else if (fresh.length > 0) {
        group = { type: 'buttons', buttons: [...fresh] };
        merged.push(group);
      }
      continue;
    }
    const key = keyOf(card);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(card);
  }
  return merged;
}
