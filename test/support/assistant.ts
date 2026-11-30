import { z } from 'zod';
import type { AiGenerateOptions, AiMessage, AiProvider, AiToolCall, AiTurn } from '@/lib/ai/provider.js';
import type { AssistantResultCard } from '@/modules/assistant/assistant.cards.js';
import type { ActionContext, ToolRegistry } from '@/modules/assistant/assistant.tools.js';

type Answer = AiTurn | Error | Promise<AiTurn>;

export class ScriptedProvider implements AiProvider {
  readonly requests: { messages: AiMessage[]; options: AiGenerateOptions }[] = [];
  private readonly answers: Answer[] = [];

  answer(...answers: Answer[]): this {
    this.answers.push(...answers);
    return this;
  }

  generate(messages: AiMessage[], options: AiGenerateOptions): Promise<AiTurn> {
    this.requests.push({ messages: structuredClone(messages), options });
    const next = this.answers.shift() ?? { text: 'Pronto.', calls: [] };
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  }
}

export function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

let callCounter = 0;

export const callTo = (name: string, args: Record<string, unknown> = {}): AiToolCall => {
  callCounter += 1;
  return { id: `call-${callCounter}`, name, args };
};

export const text = (value: string): AiTurn => ({ text: value, calls: [] });

export const calling = (...calls: AiToolCall[]): AiTurn => ({ text: '', calls });

export interface TestActions {
  executed: { args: { value: string }; context: ActionContext }[];
  outcome: () => Promise<AssistantResultCard>;
}

export function registerTestActions(tools: ToolRegistry, executorRoles: ('patient' | 'doctor' | 'admin')[] = ['patient']) {
  const actions: TestActions = {
    executed: [],
    outcome: () => Promise.resolve({ type: 'result', tone: 'success', title: 'Teste feito' }),
  };
  tools
    .register({
      name: 'propose_test',
      description: 'Propõe uma ação de teste.',
      args: z.object({ value: z.string().min(1) }),
      roles: ['patient'],
      modes: ['help'],
      run: ({ value }) =>
        Promise.resolve({
          response: { proposed: true },
          pendingAction: { tool: 'test_action', args: { value }, card: { title: 'Fazer teste', fields: [{ label: 'Valor', value }] } },
        }),
    })
    .register({
      name: 'doctor_only',
      description: 'Só para médicos.',
      args: z.object({}),
      roles: ['doctor'],
      modes: ['help'],
      run: () => Promise.resolve({ response: { secret: true } }),
    })
    .registerExecutor({
      tool: 'test_action',
      args: z.object({ value: z.string() }),
      roles: executorRoles,
      execute: (args, context) => {
        actions.executed.push({ args, context });
        return actions.outcome();
      },
    });
  return actions;
}
