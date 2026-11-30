export interface AiToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
  thoughtSignature?: string;
}

export interface AiToolResponse {
  id: string;
  name: string;
  response: Record<string, unknown>;
}

export type AiPart = { text: string } | { functionCall: AiToolCall } | { functionResponse: AiToolResponse };

export interface AiMessage {
  role: 'user' | 'model';
  parts: AiPart[];
}

export interface AiToolDeclaration {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface AiGenerateOptions {
  systemInstruction: string;
  tools: AiToolDeclaration[];
}

export interface AiTurn {
  text: string;
  calls: AiToolCall[];
}

export interface AiProvider {
  generate(messages: AiMessage[], options: AiGenerateOptions): Promise<AiTurn>;
}

export class AiRouter implements AiProvider {
  constructor(private readonly providers: readonly AiProvider[]) {}

  async generate(messages: AiMessage[], options: AiGenerateOptions): Promise<AiTurn> {
    let lastError: unknown = new Error('No AI provider configured');
    for (const provider of this.providers) {
      try {
        return await provider.generate(messages, options);
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError;
  }
}
