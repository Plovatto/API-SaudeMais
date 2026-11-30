import { Router, type Request, type RequestHandler } from 'express';
import { errorResponse, forbiddenResponse, notFoundResponse } from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { idParams } from '../../lib/params.js';
import { MINUTE } from '../../lib/time.js';
import { authOf, noStore } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import type { AssistantController } from './assistant.controller.js';
import { actionNotFound, assistantErrors } from './assistant.messages.js';
import {
  ACTION_TTL,
  ASSISTANT_CONTEXT_MESSAGES,
  ASSISTANT_DAILY_LIMITS,
  CONVERSATION_RETENTION_DAYS,
  MAX_TOOL_CALLS_PER_ROUND,
  MAX_TOOL_ROUNDS,
  assistantActionResultSchema,
  assistantAreaQuery,
  assistantReplySchema,
  assistantStateSchema,
  sendAssistantMessageSchema,
} from './assistant.model.js';

const base = '/api/assistant';
const MESSAGES_PER_MINUTE = 20;
const ACTION_TTL_MINUTES = ACTION_TTL / MINUTE;

type AssistantErrorKey = keyof typeof assistantErrors;

export function assistantErrorDoc(description: string, first: AssistantErrorKey) {
  const { code, message } = assistantErrors[first];
  return errorResponse(description, { code, message });
}

const disabledDoc = assistantErrorDoc('O assistente está desligado no servidor (`ASSISTANT_DISABLED`).', 'disabled');
const roleDoc = { 403: forbiddenResponse };
const actionErrors = {
  404: notFoundResponse(actionNotFound),
  409: assistantErrorDoc(
    'A ação já foi confirmada, cancelada ou vencida (`ASSISTANT_ACTION_RESOLVED`), outra mensagem desta conversa ainda está em andamento (`ASSISTANT_BUSY`) ou a conversa foi apagada (`ASSISTANT_CONVERSATION_RESET`).',
    'actionResolved',
  ),
  503: disabledDoc,
};
const limitsNote = `Limite diário por conta: ${ASSISTANT_DAILY_LIMITS.help} mensagens na ajuda e ${ASSISTANT_DAILY_LIMITS.reports} nos relatórios, contados no dia de São Paulo.`;

documentOperation({
  method: 'get',
  path: `${base}/state`,
  operationId: 'getAssistantState',
  tag: tags.assistant.name,
  summary: 'Abrir o assistente',
  description: `Estado do assistente para a área aberta: se está ligado, se falta aceitar o aviso de primeiro uso, o uso do dia, as últimas mensagens da conversa e as sugestões da última resposta. Com o assistente desligado no servidor, responde \`enabled: false\` sem mensagens. \`role\` precisa ser um perfil da conta e \`mode=reports\` só vale com \`role=admin\`. Os cartões de confirmação trazem o estado atual da ação. ${limitsNote} Limite: 120 leituras por minuto por IP.`,
  query: assistantAreaQuery,
  success: { status: 200, description: 'Estado do assistente.', schema: assistantStateSchema },
  errors: roleDoc,
});

documentOperation({
  method: 'post',
  path: `${base}/consent`,
  operationId: 'acceptAssistantNotice',
  tag: tags.assistant.name,
  summary: 'Aceitar o aviso do assistente',
  description:
    'Guarda que a conta leu o aviso de primeiro uso (as mensagens vão para o Gemini do Google, no plano gratuito, sem dados clínicos nem de contato). Vale para todos os modos e perfis da conta e repetir não tem efeito. Limite: 60 requisições por minuto por IP.',
  success: { status: 204, description: 'Aviso aceito.' },
  errors: { 503: disabledDoc },
});

documentOperation({
  method: 'post',
  path: `${base}/messages`,
  operationId: 'sendAssistantMessage',
  tag: tags.assistant.name,
  summary: 'Enviar uma mensagem ao assistente',
  description: `Envia a mensagem e devolve a do usuário e a resposta do assistente, sem streaming. O assistente lê as últimas ${ASSISTANT_CONTEXT_MESSAGES} mensagens da conversa e pode usar até ${MAX_TOOL_ROUNDS} rodadas de até ${MAX_TOOL_CALLS_PER_ROUND} ferramentas; leituras viram cartões e alterações viram um cartão de confirmação, que só é executado em \`/api/assistant/actions/{id}/confirm\` e vence em ${ACTION_TTL_MINUTES} minutos. Links são removidos do texto: telas, downloads e ações vêm como botões. Exige o aviso aceito (\`ASSISTANT_CONSENT_REQUIRED\`) e uma mensagem por vez em cada conversa (\`ASSISTANT_BUSY\`). Cada mensagem conta no limite do dia, e a contagem é devolvida quando o modelo falha ou a conversa some. ${limitsNote} Limite: ${MESSAGES_PER_MINUTE} mensagens por minuto por conta.`,
  body: sendAssistantMessageSchema,
  success: { status: 200, description: 'Mensagens novas e uso do dia.', schema: assistantReplySchema },
  errors: {
    ...roleDoc,
    409: assistantErrorDoc(
      'Falta aceitar o aviso de primeiro uso (`ASSISTANT_CONSENT_REQUIRED`), outra mensagem desta conversa ainda está em andamento (`ASSISTANT_BUSY`) ou a conversa foi apagada enquanto a resposta era gerada (`ASSISTANT_CONVERSATION_RESET`).',
      'consentRequired',
    ),
    429: assistantErrorDoc(
      'Limite de mensagens do dia atingido (`ASSISTANT_DAILY_LIMIT`) ou muitas requisições seguidas (`TOO_MANY_REQUESTS`).',
      'dailyLimit',
    ),
    503: assistantErrorDoc(
      'Os dois modelos falharam, por exemplo por cota esgotada (`ASSISTANT_UNAVAILABLE`), ou o assistente está desligado (`ASSISTANT_DISABLED`).',
      'unavailable',
    ),
  },
});

documentOperation({
  method: 'post',
  path: `${base}/actions/{id}/confirm`,
  operationId: 'confirmAssistantAction',
  tag: tags.assistant.name,
  summary: 'Confirmar uma ação proposta',
  description: `Executa a ação do cartão de confirmação, sem chamar o modelo e sem contar no limite do dia. A confirmação é atômica e vale uma vez; o perfil da conta é conferido de novo na hora. Devolve a mensagem com o cartão de resultado: sucesso, falha (com o motivo) ou vencida, quando passaram ${ACTION_TTL_MINUTES} minutos. Ação de outra conta responde como inexistente. Limite: 60 requisições por minuto por IP.`,
  params: idParams,
  success: { status: 200, description: 'Mensagem com o resultado.', schema: assistantActionResultSchema },
  errors: actionErrors,
});

documentOperation({
  method: 'post',
  path: `${base}/actions/{id}/cancel`,
  operationId: 'cancelAssistantAction',
  tag: tags.assistant.name,
  summary: 'Cancelar uma ação proposta',
  description:
    'Descarta a ação do cartão de confirmação, sem chamar o modelo e sem contar no limite do dia. Devolve a mensagem com o cartão de cancelada, ou de vencida se o prazo já tinha passado. Ação de outra conta responde como inexistente. Limite: 60 requisições por minuto por IP.',
  params: idParams,
  success: { status: 200, description: 'Mensagem com o resultado.', schema: assistantActionResultSchema },
  errors: actionErrors,
});

documentOperation({
  method: 'delete',
  path: `${base}/conversation`,
  operationId: 'resetAssistantConversation',
  tag: tags.assistant.name,
  summary: 'Começar uma nova conversa',
  description: `Apaga a conversa da área aberta, com as mensagens e as ações pendentes; o uso do dia não volta. Sem conversa, não tem efeito. Conversas paradas há ${CONVERSATION_RETENTION_DAYS} dias são apagadas sozinhas. Funciona mesmo com o assistente desligado. Limite: 60 requisições por minuto por IP.`,
  query: assistantAreaQuery,
  success: { status: 204, description: 'Conversa apagada.' },
  errors: roleDoc,
});

interface AssistantRouterDeps {
  controller: AssistantController;
  requireAuth: RequestHandler;
}

export function createAssistantRouter({ controller, requireAuth }: AssistantRouterDeps): Router {
  const readLimit = limitRequests(120);
  const writeLimit = limitRequests(60);
  const messagesByAccount = limitRequests(MESSAGES_PER_MINUTE, MINUTE, {
    keyGenerator: (req: Request) => authOf(req).user.id,
  });
  const router = Router();
  router.get(`${base}/state`, readLimit, noStore, requireAuth, controller.state);
  router.post(`${base}/consent`, writeLimit, noStore, requireAuth, controller.consent);
  router.post(`${base}/messages`, writeLimit, noStore, requireAuth, messagesByAccount, controller.send);
  router.post(`${base}/actions/:id/confirm`, writeLimit, noStore, requireAuth, controller.confirm);
  router.post(`${base}/actions/:id/cancel`, writeLimit, noStore, requireAuth, controller.cancel);
  router.delete(`${base}/conversation`, writeLimit, noStore, requireAuth, controller.reset);
  return router;
}
