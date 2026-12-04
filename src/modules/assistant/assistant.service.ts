import { randomUUID } from 'node:crypto';
import { logger } from '../../config/logger.js';
import { MAX_ASSISTANT_TEXT, type AssistantMode } from '../../database/schema/assistant.js';
import type { Role } from '../../database/schema/users.js';
import type { AiMessage, AiPart, AiProvider, AiToolDeclaration, AiTurn } from '../../lib/ai/provider.js';
import { AppError, notFound } from '../../lib/app-error.js';
import type { Clock } from '../../lib/clock.js';
import { KeyedLock } from '../../lib/keyed-lock.js';
import { currentLocale } from '../../lib/locale-context.js';
import { translate, type Message } from '../../lib/messages.js';
import { CLINIC_TIME_ZONE, civilDateIn } from '../../lib/time.js';
import type { FreeTextTranslator } from '../content-translations/content-translations.free-text.js';
import { mergeCards, type AssistantCard, type AssistantResultCard } from './assistant.cards.js';
import { flattenLists, plainModelText, replayWindow, toAiMessages } from './assistant.history.js';
import { actionNotFound, actionTexts, assistantErrors, emptyReply } from './assistant.messages.js';
import {
  ASSISTANT_CONSENT_VERSION,
  ASSISTANT_CONTEXT_MESSAGES,
  ASSISTANT_DAILY_LIMITS,
  ASSISTANT_STATE_MESSAGES,
  MAX_TOOL_ROUNDS,
  type AssistantArea,
  type AssistantMessageView,
  type AssistantState,
  type AssistantUsageView,
  type SendAssistantMessageInput,
} from './assistant.model.js';
import { systemInstruction } from './assistant.prompt.js';
import { localizeMessages } from './assistant.texts.js';
import { starterSuggestions } from './knowledge/index.js';
import { fixButtons } from './tools/cards.js';
import type { AssistantRepository, NewAction, NewMessage, StoredAction, StoredMessage } from './assistant.repository.js';
import {
  InvalidActionArgsError,
  type ActionContext,
  type RegisteredExecutor,
  type ToolContext,
  type ToolRegistry,
} from './assistant.tools.js';

export interface AssistantUser {
  id: string;
  roles: readonly Role[];
  ip: string | null;
}

type Resolution = 'confirmed' | 'cancelled';

export function assistantError(key: keyof typeof assistantErrors): AppError {
  const { status, code, message } = assistantErrors[key];
  return new AppError(status, code, message);
}

const usageDay = (now: Date) => civilDateIn(CLINIC_TIME_ZONE, now);

function hiddenMessage({ role, parts }: AiMessage): NewMessage {
  return { author: role, parts, text: null, hidden: true };
}

function resultMessage(card: AssistantResultCard): NewMessage {
  const summary = [card.title, card.text].filter(Boolean).join(': ');
  return { author: 'model', parts: [{ text: summary }], text: '', hidden: false, cards: [card] };
}

function unsaved(message: NewMessage, now: Date): StoredMessage {
  return { id: randomUUID(), cards: [], suggestions: [], ...message, createdAt: now };
}

function textCard(tone: AssistantResultCard['tone'], title: Message, text?: Message): AssistantResultCard {
  return { type: 'result', tone, title: translate(title), ...(text && { text: translate(text) }) };
}

export class AssistantService {
  private readonly locks = new KeyedLock();

  constructor(
    private readonly repository: AssistantRepository,
    private readonly clock: Clock,
    private readonly tools: ToolRegistry,
    private readonly provider: AiProvider | null,
    private readonly freeText: FreeTextTranslator,
  ) {}

  async state(userId: string, area: AssistantArea): Promise<AssistantState> {
    const limit = ASSISTANT_DAILY_LIMITS[area.mode];
    if (!this.provider) {
      return { enabled: false, consentRequired: false, usage: { used: 0, limit }, messages: [], suggestions: [] };
    }
    const now = this.clock.now();
    const conversationId = await this.repository.findConversation(userId, area);
    const stored = conversationId
      ? await this.repository.recentMessages(conversationId, ASSISTANT_STATE_MESSAGES, true)
      : [];
    const messages = await this.toViews(stored, now);
    const last = messages.at(-1);
    return {
      enabled: true,
      consentRequired: !(await this.repository.hasConsent(userId, ASSISTANT_CONSENT_VERSION)),
      usage: { used: await this.repository.usedOn(userId, usageDay(now), area.mode), limit },
      messages,
      suggestions: last
        ? last.author === 'model'
          ? last.suggestions
          : []
        : starterSuggestions(area.mode, area.role, currentLocale()),
    };
  }

  async consent(userId: string): Promise<void> {
    this.requireProvider();
    await this.repository.acceptConsent(userId, ASSISTANT_CONSENT_VERSION, this.clock.now());
  }

  async reset(userId: string, area: AssistantArea): Promise<void> {
    const conversationId = await this.repository.findConversation(userId, area);
    if (!conversationId) return;
    await this.withConversationLock(conversationId, () => this.repository.deleteConversation(userId, area));
  }

  async send(
    userId: string,
    input: SendAssistantMessageInput,
  ): Promise<{ messages: AssistantMessageView[]; usage: AssistantUsageView }> {
    const provider = this.requireProvider();
    const { mode, role } = input;
    if (!(await this.repository.hasConsent(userId, ASSISTANT_CONSENT_VERSION))) {
      throw assistantError('consentRequired');
    }
    const now = this.clock.now();
    return this.withConversation(userId, { mode, role }, now, (conversationId) =>
      this.withUsage(userId, mode, now, async (usage, spend) => {
        const saved = await this.converse(provider, userId, conversationId, input, now, spend);
        return { messages: await this.toViews(saved, now), usage };
      }),
    );
  }

  async withConversation<T>(
    userId: string,
    area: AssistantArea,
    now: Date,
    work: (conversationId: string) => Promise<T>,
  ): Promise<T> {
    const conversationId = await this.repository.upsertConversation(userId, area, now);
    return this.withConversationLock(conversationId, () => work(conversationId));
  }

  async withConversationLock<T>(conversationId: string, work: () => Promise<T>): Promise<T> {
    const release = this.locks.tryAcquire(conversationId);
    if (!release) throw assistantError('busy');
    try {
      return await work();
    } finally {
      release();
    }
  }

  async withUsage<T>(
    userId: string,
    mode: AssistantMode,
    now: Date,
    work: (usage: AssistantUsageView, spend: () => void) => Promise<T>,
  ): Promise<T> {
    const day = usageDay(now);
    const limit = ASSISTANT_DAILY_LIMITS[mode];
    const used = await this.repository.consumeUsage(userId, day, mode, limit);
    if (used === null) throw assistantError('dailyLimit');
    let spent = false;
    try {
      return await work({ used, limit }, () => {
        spent = true;
      });
    } catch (error) {
      if (!spent) await this.refundUsage(userId, mode, now);
      throw error;
    }
  }

  async refundUsage(userId: string, mode: AssistantMode, now: Date): Promise<void> {
    try {
      await this.repository.refundUsage(userId, usageDay(now), mode);
    } catch (error) {
      logger.error({ err: error, userId }, 'Assistant usage refund failed');
    }
  }

  async resolve(user: AssistantUser, actionId: string, resolution: Resolution): Promise<{ messages: AssistantMessageView[] }> {
    this.requireProvider();
    const found = await this.repository.findAction(actionId, user.id);
    if (!found) throw notFound(actionNotFound);
    return this.withConversationLock(found.conversationId, async () => {
      const now = this.clock.now();
      const claimed = await this.repository.claimAction(actionId, user.id, resolution, now);
      const saved = claimed
        ? await this.finish(user, claimed, resolution, now)
        : await this.refuse(user.id, actionId, now);
      if (!saved) throw assistantError('conversationReset');
      return { messages: await this.toViews([saved], now) };
    });
  }

  private async converse(
    provider: AiProvider,
    userId: string,
    conversationId: string,
    { mode, role, text, context }: SendAssistantMessageInput,
    now: Date,
    spend: () => void,
  ): Promise<StoredMessage[]> {
    const locale = currentLocale();
    const toolContext: ToolContext = { userId, role, mode, locale, now };
    const instruction = systemInstruction({ mode, role, locale, at: now, ...(context && { context }) });
    const declarations = this.tools.declarationsFor(role, mode);
    const history = replayWindow(await this.repository.recentMessages(conversationId, ASSISTANT_CONTEXT_MESSAGES, false));
    const question: NewMessage = { author: 'user', parts: [{ text }], text, hidden: false };
    const conversation = toAiMessages([...history, question]);
    const hidden: NewMessage[] = [];
    const cards: AssistantCard[] = [];
    const actions: (NewAction & { card: { title: string; fields: { label: string; value: string }[] } })[] = [];
    let suggestions: string[] = [];

    let turn = await this.generate(provider, conversation, instruction, declarations, spend);
    for (let round = 0; turn.calls.length > 0; round += 1) {
      if (round === MAX_TOOL_ROUNDS) {
        turn = await this.generate(provider, conversation, instruction, [], spend);
        break;
      }
      const outcomes = await this.tools.runRound(turn.calls, toolContext);
      const responses: AiPart[] = outcomes.map(({ call: { id, name }, response }) => ({
        functionResponse: { id, name, response },
      }));
      for (const outcome of outcomes) {
        cards.push(...(outcome.cards ?? []));
        suggestions = outcome.suggestions ?? suggestions;
        if (outcome.pendingAction) {
          const { tool, args, card } = outcome.pendingAction;
          actions.push({ userId, role, tool, args, card });
        }
      }
      const exchange: AiMessage[] = [
        {
          role: 'model',
          parts: [...(turn.text ? [{ text: turn.text }] : []), ...turn.calls.map((functionCall) => ({ functionCall }))],
        },
        { role: 'user', parts: responses },
      ];
      conversation.push(...exchange);
      hidden.push(...exchange.map(hiddenMessage));
      turn = await this.generate(provider, conversation, instruction, declarations, spend);
    }

    const stripped = flattenLists(plainModelText(turn.text)).slice(0, MAX_ASSISTANT_TEXT);
    const reply = stripped || (cards.length === 0 && actions.length === 0 ? translate(emptyReply) : '');
    const saved = await this.repository.saveTurn(
      conversationId,
      actions.map(({ card: _card, ...action }) => action),
      (actionIds) => [
        question,
        ...hidden,
        {
          author: 'model',
          parts: [{ text: reply }],
          text: reply,
          hidden: false,
          suggestions: [...new Set(suggestions.map(plainModelText).filter(Boolean))],
          cards: [
            ...mergeCards(cards),
            ...actions.map(({ card }, index) => ({
              type: 'confirm' as const,
              actionId: actionIds[index] ?? '',
              ...card,
              state: 'pending' as const,
            })),
          ],
        },
      ],
      now,
    );
    if (!saved) throw assistantError('conversationReset');
    return saved.filter((message) => !message.hidden);
  }

  private async generate(
    provider: AiProvider,
    messages: AiMessage[],
    instruction: string,
    tools: AiToolDeclaration[],
    spend: () => void,
  ): Promise<AiTurn> {
    try {
      const turn = await provider.generate(messages, { systemInstruction: instruction, tools });
      spend();
      return turn;
    } catch (error) {
      logger.error({ err: error }, 'Assistant models failed');
      throw assistantError('unavailable');
    }
  }

  private async finish(
    user: AssistantUser,
    action: StoredAction,
    resolution: Resolution,
    now: Date,
  ): Promise<StoredMessage | null> {
    if (resolution === 'cancelled') {
      const card = textCard('info', actionTexts.cancelled.title, actionTexts.cancelled.text);
      return this.repository.resolveAction(action.conversationId, { id: action.id, status: 'cancelled' }, resultMessage(card), now);
    }
    const executor = user.roles.includes(action.role) ? this.tools.executorFor(action.tool, action.role) : undefined;
    if (!executor) {
      const card = textCard('error', actionTexts.failed.title, actionTexts.forbidden.text);
      return this.repository.resolveAction(
        action.conversationId,
        { id: action.id, status: 'failed', result: { error: 'FORBIDDEN' } },
        resultMessage(card),
        now,
      );
    }
    const context: ActionContext = { userId: user.id, role: action.role, locale: currentLocale(), now, ip: user.ip };
    const outcome = await this.execute(executor, action, context);
    const message = resultMessage(outcome.card);
    const saved = await this.repository.resolveAction(action.conversationId, { id: action.id, ...outcome.change }, message, now);
    return saved ?? unsaved(message, now);
  }

  private async execute(
    executor: RegisteredExecutor,
    action: StoredAction,
    context: ActionContext,
  ): Promise<{ card: AssistantResultCard; change: { status: 'confirmed' | 'failed'; result: Record<string, unknown> } }> {
    try {
      const card = await executor.execute(action.args, context);
      return { card, change: { status: 'confirmed', result: card } };
    } catch (error) {
      if (error instanceof AppError) {
        const buttons = fixButtons(error.code, context.role, context.locale);
        const card = {
          ...textCard('error', actionTexts.failed.title),
          text: translate(error.localized),
          ...(buttons.length > 0 && { buttons }),
        };
        return { card, change: { status: 'failed', result: { error: error.code } } };
      }
      if (error instanceof InvalidActionArgsError) {
        logger.error({ err: error, actionId: action.id }, 'Assistant action arguments are invalid');
        return {
          card: textCard('error', actionTexts.failed.title),
          change: { status: 'failed', result: { error: 'INVALID_ARGS' } },
        };
      }
      await this.repository.resolveAction(
        action.conversationId,
        { id: action.id, status: 'failed', result: { error: 'INTERNAL_ERROR' } },
        resultMessage(textCard('error', actionTexts.failed.title)),
        context.now,
      );
      throw error;
    }
  }

  private async refuse(userId: string, actionId: string, now: Date): Promise<StoredMessage | null> {
    const current = await this.repository.findAction(actionId, userId);
    if (!current) throw notFound(actionNotFound);
    const unnotified = current.status === 'pending' || (current.status === 'expired' && current.result === null);
    if (!unnotified) throw assistantError('actionResolved');
    const card = textCard('info', actionTexts.expired.title, actionTexts.expired.text);
    return this.repository.resolveAction(
      current.conversationId,
      { id: actionId, status: 'expired', result: { error: 'EXPIRED' } },
      resultMessage(card),
      now,
    );
  }

  async toViews(messages: StoredMessage[], now: Date): Promise<AssistantMessageView[]> {
    const actionIds = messages.flatMap(({ cards }) => cards.flatMap((card) => (card.type === 'confirm' ? [card.actionId] : [])));
    const states = await this.repository.actionStates(actionIds, now);
    return localizeMessages(
      this.freeText,
      messages.map(({ id, author, text, cards, suggestions, createdAt }) => ({
        id,
        author,
        text: text ?? '',
        cards: cards.map((card) =>
          card.type === 'confirm' ? { ...card, state: states.get(card.actionId) ?? card.state } : card,
        ),
        suggestions,
        createdAt: createdAt.toISOString(),
      })),
    );
  }

  private requireProvider(): AiProvider {
    if (!this.provider) throw assistantError('disabled');
    return this.provider;
  }

}
