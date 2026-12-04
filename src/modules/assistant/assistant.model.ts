import '../../docs/zod-extend.js';
import { z } from 'zod';
import { assistantAuthors, assistantModes, type AssistantMode } from '../../database/schema/assistant.js';
import { roles } from '../../database/schema/users.js';
import { countSchema } from '../../docs/common-schemas.js';
import { registry } from '../../docs/registry.js';
import { localized } from '../../lib/messages.js';
import { boundedText } from '../../lib/text.js';
import { MINUTE } from '../../lib/time.js';
import { reportPeriod } from '../admin-reports/admin-reports.model.js';
import { translatedOnRead } from '../content-translations/content-translations.model.js';
import { assistantCardSchema, assistantScreens } from './assistant.cards.js';
import { reportsAreaOnly } from './assistant.messages.js';

export const ASSISTANT_CONSENT_VERSION = 1;
export const ASSISTANT_DAILY_LIMITS: Readonly<Record<AssistantMode, number>> = { help: 50, reports: 30 };
export const MAX_ASSISTANT_INPUT = 1000;
export const ASSISTANT_CONTEXT_MESSAGES = 20;
export const ASSISTANT_STATE_MESSAGES = 50;
export const MAX_TOOL_ROUNDS = 3;
export const MAX_TOOL_CALLS_PER_ROUND = 5;
export const MAX_SUGGESTIONS = 3;
export const ACTION_TTL = 15 * MINUTE;
export const CONVERSATION_RETENTION_DAYS = 30;
export const USAGE_RETENTION_DAYS = 90;

const mode = z
  .enum(assistantModes, localized({ pt: 'Escolha um modo válido.', en: 'Choose a valid mode.' }))
  .openapi({ description: 'General help (`help`) or questions about the reports (`reports`, administrators only).', example: 'help' });

const role = z
  .enum(roles, localized({ pt: 'Informe o perfil da área aberta.', en: 'Enter the role of the open area.' }))
  .openapi({ description: 'Role of the area open in the client; must be one of the account\'s roles.', example: 'patient' });

const areaShape = { mode, role };

function reportsForAdmins<T extends z.ZodType<{ mode: AssistantMode; role: string }>>(schema: T): T {
  return schema.refine((area) => area.mode !== 'reports' || area.role === 'admin', {
    path: ['role'],
    ...localized(reportsAreaOnly),
  });
}

export const assistantAreaQuery = reportsForAdmins(z.strictObject(areaShape));

const contextSchema = z
  .strictObject({
    screen: z.enum(assistantScreens).optional().openapi({ description: 'Screen open in the client.', example: 'patient.home' }),
    period: reportPeriod
      .optional()
      .openapi({ description: 'Period open on the reports page.' }),
  })
  .openapi({ description: 'What the user is looking at, so the assistant can understand the question.' });

export const sendAssistantMessageSchema = registry.register(
  'SendAssistantMessageRequest',
  reportsForAdmins(
    z.strictObject({
      ...areaShape,
      text: boundedText({ pt: 'A mensagem', en: 'The message' }, 1, MAX_ASSISTANT_INPUT, { multiline: true }).openapi({
        description: 'Question or request from the user.',
        example: 'What are my upcoming bookings?',
      }),
      context: contextSchema.optional(),
    }),
  ).openapi({
    example: { mode: 'help', role: 'patient', text: 'What are my upcoming bookings?', context: { screen: 'patient.home' } },
  }),
);

export const assistantUsageSchema = registry.register(
  'AssistantUsage',
  z
    .object({
      used: countSchema('Messages sent today in this mode (day in São Paulo time zone).', 3),
      limit: countSchema('Daily message limit for this mode.', ASSISTANT_DAILY_LIMITS.help),
    })
    .openapi({ description: 'Usage for the day; confirming and cancelling actions do not count.' }),
);

export const assistantMessageSchema = registry.register(
  'AssistantMessage',
  z.object({
    id: z.uuid(),
    author: z.enum(assistantAuthors).openapi({ description: 'Who wrote it: the user (`user`) or the assistant (`model`).' }),
    text: z.string().openapi({
      description: `Text in simple markdown, without links; may be empty when the message only carries cards. The user's own messages and the assistant's replies are stored as written; when the conversation is opened in another language, they follow the free-text rule.${translatedOnRead}`,
      example: 'You have an appointment tomorrow at 2:00 PM.',
    }),
    cards: z.array(assistantCardSchema).openapi({
      description: `Cards of the reply. Their visible texts (titles, labels, values, table cells, prompts) follow the free-text rule; keys, identifiers, screens and numbers never change.${translatedOnRead}`,
    }),
    suggestions: z.array(z.string()).openapi({
      description: `Up to ${MAX_SUGGESTIONS} suggested replies for the user to tap.${translatedOnRead}`,
      example: ['Reschedule'],
    }),
    createdAt: z.iso.datetime(),
  }),
);

export const assistantStateSchema = registry.register(
  'AssistantState',
  z.object({
    enabled: z.boolean().openapi({ description: 'Whether the assistant is turned on on the server.', example: true }),
    consentRequired: z
      .boolean()
      .openapi({ description: 'Whether the user still needs to accept the first-use notice.', example: false }),
    usage: assistantUsageSchema,
    messages: z.array(assistantMessageSchema).openapi({
      description: `Last ${ASSISTANT_STATE_MESSAGES} messages of the conversation, oldest to newest.`,
    }),
    suggestions: z.array(z.string()).openapi({
      description:
        'Suggestions from the assistant\'s last reply; with an empty conversation, starter questions for the role in the request language.',
    }),
  }),
);

export const assistantReplySchema = registry.register(
  'AssistantReply',
  z.object({
    messages: z.array(assistantMessageSchema).openapi({
      description: 'New messages: the user\'s and the assistant\'s reply.',
    }),
    usage: assistantUsageSchema,
  }),
);

export const assistantActionResultSchema = registry.register(
  'AssistantActionResult',
  z.object({
    messages: z.array(assistantMessageSchema).openapi({ description: 'Assistant message with the result card.' }),
  }),
);

export type AssistantArea = z.infer<typeof assistantAreaQuery>;
export type SendAssistantMessageInput = z.infer<typeof sendAssistantMessageSchema>;
export type AssistantMessageView = z.infer<typeof assistantMessageSchema>;
export type AssistantState = z.infer<typeof assistantStateSchema>;
export type AssistantUsageView = z.infer<typeof assistantUsageSchema>;
