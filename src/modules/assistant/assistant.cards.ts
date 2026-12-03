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
    'Key of the screen in the client, never a URL. Patient: `patient.*`; doctor: `doctor.*`; administrator: `admin.*`; everyone: `notifications`. Screens for a single record (`patient.reschedule-appointment`, `patient.reschedule-exam`, `patient.exam-result`, `doctor.patient`, `admin.user`) take `params.id`.',
  example: 'patient.bookings',
});

const period = z.object(periodShape);
const valueFormat = z.enum(valueFormats).openapi({
  description:
    'How to display the number: count (`count`), percentage from 0 to 100 (`percent`), rating from 1 to 5 (`rating`), hours (`hours`) or days (`days`).',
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
          .openapi({ description: 'Screen parameters, such as `id`.', example: { id: '0190a5d2-7c1e-7b3a-9f4d-2e8b6c1a5f30' } }),
      }),
      z.object({
        type: z.literal('download'),
        resource: z.enum(['exam-result', 'clinical-document']).openapi({ example: 'exam-result' }),
        id: uuidParam,
      }),
      z.object({
        type: z.literal('prompt'),
        text: z.string().openapi({ description: 'Sent as a new user message.', example: 'What slots are available tomorrow?' }),
      }),
      z.object({ type: z.literal('apply-period'), ...periodShape }),
    ])
    .openapi({
      description:
        'What the button does: open a screen (`navigate`), download a file (`download`), send a text as a new message (`prompt`) or apply the period on the reports page (`apply-period`, reports only).',
    }),
);

export const assistantButtonSchema = registry.register(
  'AssistantButton',
  z.object({
    label: z.string().openapi({ example: 'View bookings' }),
    action: assistantButtonActionSchema,
  }),
);

const buttons = z.array(assistantButtonSchema);

export const assistantButtonsCardSchema = registry.register(
  'AssistantButtonsCard',
  z.object({ type: z.literal('buttons'), buttons }).openapi({ description: 'Group of action buttons.' }),
);

export const assistantConfirmCardSchema = registry.register(
  'AssistantConfirmCard',
  z
    .object({
      type: z.literal('confirm'),
      actionId: z.uuid().openapi({ description: 'Action to confirm or cancel.' }),
      title: z.string().openapi({ example: 'Book appointment' }),
      fields: z
        .array(z.object({ label: z.string(), value: z.string() }))
        .openapi({ example: [{ label: 'Date', value: 'Nov 25, 2026, 2:00 PM' }] }),
      state: z.enum(assistantActionStatuses).openapi({
        description:
          'Current state of the action, read on the spot: pending (`pending`), confirmed (`confirmed`), cancelled (`cancelled`), expired (`expired`) or failed (`failed`).',
        example: 'pending',
      }),
    })
    .openapi({ description: 'Action proposed by the assistant, which only happens when the user confirms.' }),
);

export const assistantResultCardSchema = registry.register(
  'AssistantResultCard',
  z
    .object({
      type: z.literal('result'),
      tone: z.enum(cardTones).openapi({ example: 'success' }),
      title: z.string().openapi({ example: 'Appointment booked' }),
      text: z.string().optional(),
      buttons: buttons.optional(),
    })
    .openapi({ description: 'Outcome of an action that was confirmed, cancelled or expired.' }),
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
      empty: z.string().optional().openapi({ description: 'Text for the empty list.' }),
    })
    .openapi({ description: 'List of records, such as bookings or notices.' }),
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
        .openapi({ description: 'Change against the previous period; `percent` is null when the previous value is zero.' }),
      better: z.enum(['up', 'down']).openapi({ description: 'Whether an increase is good (`up`) or bad (`down`).' }),
    })
    .openapi({ description: 'Number for a period, computed on the server, with an optional comparison.' }),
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
    .openapi({ description: 'Line or bar chart.' }),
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
    .openapi({ description: 'Table; each row uses the keys of `columns`.' }),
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
          prompt: z.string().openapi({ description: 'Question to drill into the point.' }),
        }),
      ),
    })
    .openapi({ description: 'What changed in the period, as bullet points.' }),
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
    .openapi({ description: 'Card shown alongside the reply; the kind is in `type`.' }),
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
