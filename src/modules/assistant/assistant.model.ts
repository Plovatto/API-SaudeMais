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
  .openapi({ description: 'Ajuda geral (`help`) ou perguntas sobre os relatórios (`reports`, só administradores).', example: 'help' });

const role = z
  .enum(roles, localized({ pt: 'Informe o perfil da área aberta.', en: 'Enter the role of the open area.' }))
  .openapi({ description: 'Perfil da área aberta no cliente; precisa ser um perfil da conta.', example: 'patient' });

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
    screen: z.enum(assistantScreens).optional().openapi({ description: 'Tela aberta no cliente.', example: 'patient.home' }),
    period: reportPeriod
      .optional()
      .openapi({ description: 'Período aberto na página de relatórios.' }),
  })
  .openapi({ description: 'O que o usuário está vendo, para o assistente entender a pergunta.' });

export const sendAssistantMessageSchema = registry.register(
  'SendAssistantMessageRequest',
  reportsForAdmins(
    z.strictObject({
      ...areaShape,
      text: boundedText({ pt: 'A mensagem', en: 'The message' }, 1, MAX_ASSISTANT_INPUT, { multiline: true }).openapi({
        description: 'Pergunta ou pedido do usuário.',
        example: 'Quais são meus próximos agendamentos?',
      }),
      context: contextSchema.optional(),
    }),
  ).openapi({
    example: { mode: 'help', role: 'patient', text: 'Quais são meus próximos agendamentos?', context: { screen: 'patient.home' } },
  }),
);

export const assistantUsageSchema = registry.register(
  'AssistantUsage',
  z
    .object({
      used: countSchema('Mensagens enviadas hoje neste modo (dia no fuso de São Paulo).', 3),
      limit: countSchema('Limite diário de mensagens deste modo.', ASSISTANT_DAILY_LIMITS.help),
    })
    .openapi({ description: 'Uso do dia; confirmar e cancelar ações não contam.' }),
);

export const assistantMessageSchema = registry.register(
  'AssistantMessage',
  z.object({
    id: z.uuid(),
    author: z.enum(assistantAuthors).openapi({ description: 'Quem escreveu: o usuário (`user`) ou o assistente (`model`).' }),
    text: z.string().openapi({
      description: 'Texto em markdown simples, sem links; pode ser vazio quando a mensagem só traz cartões.',
      example: 'Você tem uma consulta amanhã às 14:00.',
    }),
    cards: z.array(assistantCardSchema),
    suggestions: z
      .array(z.string())
      .openapi({ description: `Até ${MAX_SUGGESTIONS} respostas sugeridas para o usuário tocar.`, example: ['Remarcar'] }),
    createdAt: z.iso.datetime(),
  }),
);

export const assistantStateSchema = registry.register(
  'AssistantState',
  z.object({
    enabled: z.boolean().openapi({ description: 'Se o assistente está ligado no servidor.', example: true }),
    consentRequired: z
      .boolean()
      .openapi({ description: 'Se o usuário ainda precisa aceitar o aviso de primeiro uso.', example: false }),
    usage: assistantUsageSchema,
    messages: z.array(assistantMessageSchema).openapi({
      description: `Últimas ${ASSISTANT_STATE_MESSAGES} mensagens da conversa, da mais antiga para a mais nova.`,
    }),
    suggestions: z.array(z.string()).openapi({
      description:
        'Sugestões da última resposta do assistente; com a conversa vazia, perguntas iniciais do perfil no idioma da requisição.',
    }),
  }),
);

export const assistantReplySchema = registry.register(
  'AssistantReply',
  z.object({
    messages: z.array(assistantMessageSchema).openapi({
      description: 'Mensagens novas: a do usuário e a resposta do assistente.',
    }),
    usage: assistantUsageSchema,
  }),
);

export const assistantActionResultSchema = registry.register(
  'AssistantActionResult',
  z.object({
    messages: z.array(assistantMessageSchema).openapi({ description: 'Mensagem do assistente com o cartão de resultado.' }),
  }),
);

export type AssistantArea = z.infer<typeof assistantAreaQuery>;
export type SendAssistantMessageInput = z.infer<typeof sendAssistantMessageSchema>;
export type AssistantMessageView = z.infer<typeof assistantMessageSchema>;
export type AssistantState = z.infer<typeof assistantStateSchema>;
export type AssistantUsageView = z.infer<typeof assistantUsageSchema>;
