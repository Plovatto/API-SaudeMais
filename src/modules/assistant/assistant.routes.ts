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

const disabledDoc = assistantErrorDoc('The assistant is turned off on the server (`ASSISTANT_DISABLED`).', 'disabled');
const roleDoc = { 403: forbiddenResponse };
const actionErrors = {
  404: notFoundResponse(actionNotFound),
  409: assistantErrorDoc(
    'The action was already confirmed, cancelled or expired (`ASSISTANT_ACTION_RESOLVED`), another message in this conversation is still in progress (`ASSISTANT_BUSY`) or the conversation was deleted (`ASSISTANT_CONVERSATION_RESET`).',
    'actionResolved',
  ),
  503: disabledDoc,
};
const limitsNote = `Daily limit per account: ${ASSISTANT_DAILY_LIMITS.help} messages in help and ${ASSISTANT_DAILY_LIMITS.reports} in reports, counted by the São Paulo day.`;

documentOperation({
  method: 'get',
  path: `${base}/state`,
  operationId: 'getAssistantState',
  tag: tags.assistant.name,
  summary: 'Open the assistant',
  description: `Assistant state for the open area: whether it is turned on, whether the first-use notice still needs to be accepted, the usage for the day, the last messages of the conversation and the suggestions from the last reply. With the assistant turned off on the server, responds \`enabled: false\` with no messages. \`role\` must be one of the account's roles and \`mode=reports\` is only valid with \`role=admin\`. Confirmation cards carry the action's current state. ${limitsNote} Limit: 120 reads per minute per IP.`,
  query: assistantAreaQuery,
  success: { status: 200, description: 'Assistant state.', schema: assistantStateSchema },
  errors: roleDoc,
});

documentOperation({
  method: 'post',
  path: `${base}/consent`,
  operationId: 'acceptAssistantNotice',
  tag: tags.assistant.name,
  summary: 'Accept the assistant notice',
  description:
    'Records that the account has read the first-use notice (messages go to Google\'s Gemini, on the free plan, without clinical or contact data). Applies to all modes and roles of the account and repeating it has no effect. Limit: 60 requests per minute per IP.',
  success: { status: 204, description: 'Notice accepted.' },
  errors: { 503: disabledDoc },
});

documentOperation({
  method: 'post',
  path: `${base}/messages`,
  operationId: 'sendAssistantMessage',
  tag: tags.assistant.name,
  summary: 'Send a message to the assistant',
  description: `Sends the message and returns the user's message and the assistant's reply, without streaming. The assistant reads the last ${ASSISTANT_CONTEXT_MESSAGES} messages of the conversation and can use up to ${MAX_TOOL_ROUNDS} rounds of up to ${MAX_TOOL_CALLS_PER_ROUND} tools; reads become cards and changes become a confirmation card, which is only executed at \`/api/assistant/actions/{id}/confirm\` and expires in ${ACTION_TTL_MINUTES} minutes. Links are removed from the text: screens, downloads and actions come as buttons. Requires the notice to be accepted (\`ASSISTANT_CONSENT_REQUIRED\`) and one message at a time per conversation (\`ASSISTANT_BUSY\`). Each message counts toward the daily limit, and the count is given back only when the model fails before answering, never once the model has been called. Resetting the conversation while a message is being answered is refused (\`ASSISTANT_BUSY\`). ${limitsNote} Limit: ${MESSAGES_PER_MINUTE} messages per minute per account.`,
  body: sendAssistantMessageSchema,
  success: { status: 200, description: 'New messages and usage for the day.', schema: assistantReplySchema },
  errors: {
    ...roleDoc,
    409: assistantErrorDoc(
      'The first-use notice has not been accepted (`ASSISTANT_CONSENT_REQUIRED`), another message in this conversation is still in progress (`ASSISTANT_BUSY`) or the conversation was deleted while the reply was being generated (`ASSISTANT_CONVERSATION_RESET`).',
      'consentRequired',
    ),
    429: assistantErrorDoc(
      'Daily message limit reached (`ASSISTANT_DAILY_LIMIT`) or too many requests in a row (`TOO_MANY_REQUESTS`).',
      'dailyLimit',
    ),
    503: assistantErrorDoc(
      'Both models failed, for example because the quota is exhausted (`ASSISTANT_UNAVAILABLE`), or the assistant is turned off (`ASSISTANT_DISABLED`).',
      'unavailable',
    ),
  },
});

documentOperation({
  method: 'post',
  path: `${base}/actions/{id}/confirm`,
  operationId: 'confirmAssistantAction',
  tag: tags.assistant.name,
  summary: 'Confirm a proposed action',
  description: `Executes the action on the confirmation card, without calling the model and without counting toward the daily limit. Confirmation is atomic and single-use; the account's role is checked again on the spot. Returns the message with the result card: success, failure (with the reason) or expired, once ${ACTION_TTL_MINUTES} minutes have passed. An action from another account responds as nonexistent. Limit: 60 requests per minute per IP.`,
  params: idParams,
  success: { status: 200, description: 'Message with the outcome.', schema: assistantActionResultSchema },
  errors: actionErrors,
});

documentOperation({
  method: 'post',
  path: `${base}/actions/{id}/cancel`,
  operationId: 'cancelAssistantAction',
  tag: tags.assistant.name,
  summary: 'Cancel a proposed action',
  description:
    'Discards the action on the confirmation card, without calling the model and without counting toward the daily limit. Returns the message with the cancelled card, or the expired card if the deadline had already passed. An action from another account responds as nonexistent. Limit: 60 requests per minute per IP.',
  params: idParams,
  success: { status: 200, description: 'Message with the outcome.', schema: assistantActionResultSchema },
  errors: actionErrors,
});

documentOperation({
  method: 'delete',
  path: `${base}/conversation`,
  operationId: 'resetAssistantConversation',
  tag: tags.assistant.name,
  summary: 'Start a new conversation',
  description: `Deletes the conversation of the open area, with its messages and pending actions; the usage for the day is not restored. With no conversation, it has no effect. While a message of the conversation is being answered, it is refused (\`ASSISTANT_BUSY\`). Conversations idle for ${CONVERSATION_RETENTION_DAYS} days are deleted automatically. Works even with the assistant turned off. Limit: 60 requests per minute per IP.`,
  query: assistantAreaQuery,
  success: { status: 204, description: 'Conversation deleted.' },
  errors: {
    ...roleDoc,
    409: assistantErrorDoc('A message of this conversation is still being answered (`ASSISTANT_BUSY`).', 'busy'),
  },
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
