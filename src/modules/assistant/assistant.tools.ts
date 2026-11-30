import { z } from 'zod';
import { assistantModes, type AssistantMode } from '../../database/schema/assistant.js';
import { roles as allRoles, type Role } from '../../database/schema/users.js';
import type { AiToolCall, AiToolDeclaration } from '../../lib/ai/provider.js';
import { AppError } from '../../lib/app-error.js';
import type { Locale } from '../../lib/locale.js';
import { translate } from '../../lib/messages.js';
import type { AssistantCard, AssistantConfirmCard, AssistantResultCard } from './assistant.cards.js';
import { MAX_SUGGESTIONS, MAX_TOOL_CALLS_PER_ROUND } from './assistant.model.js';

export const MAX_TOOL_RESPONSE_BYTES = 8000;

export interface ToolContext {
  userId: string;
  role: Role;
  mode: AssistantMode;
  locale: Locale;
  now: Date;
}

export type ActionContext = Omit<ToolContext, 'mode'> & { ip: string | null };

export type DeclarationContext = Pick<ToolContext, 'role' | 'mode'>;

export type ToolArgs<A> = z.ZodType<A> | ((context: DeclarationContext) => z.ZodType<A>);

export interface ActionProposal {
  tool: string;
  args: Record<string, unknown>;
  card: Pick<AssistantConfirmCard, 'title' | 'fields'>;
}

export interface ToolOutcome {
  response: Record<string, unknown>;
  cards?: AssistantCard[];
  suggestions?: string[];
  pendingAction?: ActionProposal;
}

export interface AssistantTool<A> {
  name: string;
  description: string;
  args: ToolArgs<A>;
  roles: readonly Role[];
  modes: readonly AssistantMode[];
  run(args: A, context: ToolContext): Promise<ToolOutcome>;
}

export interface ActionExecutor<A> {
  tool: string;
  args: z.ZodType<A>;
  roles: readonly Role[];
  execute(args: A, context: ActionContext): Promise<AssistantResultCard>;
}

interface RegisteredTool {
  declaration: (context: DeclarationContext) => AiToolDeclaration;
  roles: readonly Role[];
  modes: readonly AssistantMode[];
  invoke(args: unknown, context: ToolContext): Promise<ToolOutcome>;
}

export interface RegisteredExecutor {
  roles: readonly Role[];
  execute(args: unknown, context: ActionContext): Promise<AssistantResultCard>;
}

export class InvalidActionArgsError extends Error {
  constructor(tool: string) {
    super(`Stored arguments of ${tool} no longer match its executor`);
    this.name = 'InvalidActionArgsError';
  }
}

const failure = (error: string, extra: Record<string, unknown> = {}): ToolOutcome => ({ response: { error, ...extra } });

function argsFor<A>(args: ToolArgs<A>, context: DeclarationContext): z.ZodType<A> {
  return typeof args === 'function' ? args(context) : args;
}

function declarations<A>({ name, description, args }: AssistantTool<A>): (context: DeclarationContext) => AiToolDeclaration {
  const made = new Map<string, AiToolDeclaration>();
  return (context) => {
    const key = typeof args === 'function' ? `${context.role}:${context.mode}` : '';
    const cached = made.get(key);
    if (cached) return cached;
    const { $schema: _schema, ...parameters } = z.toJSONSchema(argsFor(args, context), { io: 'input' });
    const declaration = { name, description, parameters };
    made.set(key, declaration);
    return declaration;
  };
}

function minimized(outcome: ToolOutcome): ToolOutcome {
  return Buffer.byteLength(JSON.stringify(outcome.response)) <= MAX_TOOL_RESPONSE_BYTES
    ? outcome
    : { ...outcome, response: { error: 'response_too_large' } };
}

export class ToolRegistry {
  private readonly tools = new Map<string, RegisteredTool>();
  private readonly executors = new Map<string, RegisteredExecutor>();

  register<A>(tool: AssistantTool<A>): this {
    if (this.tools.has(tool.name)) throw new Error(`Assistant tool ${tool.name} is already registered`);
    this.tools.set(tool.name, {
      declaration: declarations(tool),
      roles: tool.roles,
      modes: tool.modes,
      invoke: async (args, context) => {
        const parsed = argsFor(tool.args, context).safeParse(args);
        return parsed.success ? tool.run(parsed.data, context) : failure('invalid_args');
      },
    });
    return this;
  }

  registerExecutor<A>(executor: ActionExecutor<A>): this {
    if (this.executors.has(executor.tool)) throw new Error(`Assistant executor ${executor.tool} is already registered`);
    this.executors.set(executor.tool, {
      roles: executor.roles,
      execute: (args, context) => {
        const parsed = executor.args.safeParse(args);
        if (!parsed.success) throw new InvalidActionArgsError(executor.tool);
        return executor.execute(parsed.data, context);
      },
    });
    return this;
  }

  declarationsFor(role: Role, mode: AssistantMode): AiToolDeclaration[] {
    return [...this.tools.values()]
      .filter((tool) => tool.roles.includes(role) && tool.modes.includes(mode))
      .map(({ declaration }) => declaration({ role, mode }));
  }

  private async run({ name, args }: AiToolCall, context: ToolContext): Promise<ToolOutcome> {
    const tool = this.tools.get(name);
    if (!tool?.roles.includes(context.role) || !tool.modes.includes(context.mode)) return failure('unknown_tool');
    try {
      return minimized(await tool.invoke(args, context));
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      return failure(error.code, { message: translate(error.localized, context.locale) });
    }
  }

  async runRound(calls: AiToolCall[], context: ToolContext): Promise<(ToolOutcome & { call: AiToolCall })[]> {
    const outcomes: (ToolOutcome & { call: AiToolCall })[] = [];
    for (const [index, call] of calls.entries()) {
      const outcome = index < MAX_TOOL_CALLS_PER_ROUND ? await this.run(call, context) : failure('too_many_calls');
      outcomes.push({ ...outcome, call });
    }
    return outcomes;
  }

  executorFor(tool: string, role: Role): RegisteredExecutor | undefined {
    const executor = this.executors.get(tool);
    return executor?.roles.includes(role) ? executor : undefined;
  }
}

export const suggestRepliesTool: AssistantTool<{ items: string[] }> = {
  name: 'suggest_replies',
  description: `Offer up to ${MAX_SUGGESTIONS} short replies the user can tap to continue the conversation. Write them in the user language, as the user would say them.`,
  args: z.object({
    items: z.array(z.string().trim().min(1).max(80)).min(1).max(MAX_SUGGESTIONS),
  }),
  roles: allRoles,
  modes: assistantModes,
  run: ({ items }) => Promise.resolve({ response: { ok: true }, suggestions: items }),
};
