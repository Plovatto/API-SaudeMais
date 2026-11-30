import { randomUUID } from 'node:crypto';
import {
  ApiError,
  FinishReason,
  GoogleGenAI,
  type GenerateContentParameters,
  type GenerateContentResponse,
  type Part,
} from '@google/genai';
import { logger } from '../../config/logger.js';
import { AiRouter, type AiGenerateOptions, type AiMessage, type AiPart, type AiProvider, type AiTurn } from './provider.js';

export const AI_PRIMARY_MODEL = 'gemini-3.5-flash-lite';
export const AI_FALLBACK_MODEL = 'gemini-3.1-flash-lite';
export const AI_MAX_OUTPUT_TOKENS = 1024;

export interface GeminiClient {
  models: {
    generateContent(params: GenerateContentParameters): Promise<GenerateContentResponse>;
  };
}

class MalformedFunctionCallError extends Error {
  constructor() {
    super('MALFORMED_FUNCTION_CALL');
    this.name = 'MalformedFunctionCallError';
  }
}

function toGeminiPart(part: AiPart): Part {
  if ('text' in part) return { text: part.text };
  if ('functionResponse' in part) return { functionResponse: part.functionResponse };
  const { thoughtSignature, ...functionCall } = part.functionCall;
  return { functionCall, ...(thoughtSignature && { thoughtSignature }) };
}

function readTurn(response: GenerateContentResponse): AiTurn {
  const parts = response.candidates?.[0]?.content?.parts ?? [];
  const text = parts.map((part) => (part.thought ? '' : (part.text ?? ''))).join('');
  const calls = parts.flatMap(({ functionCall, thoughtSignature }) =>
    functionCall?.name
      ? [
          {
            id: functionCall.id ?? randomUUID(),
            name: functionCall.name,
            args: functionCall.args ?? {},
            ...(thoughtSignature && { thoughtSignature }),
          },
        ]
      : [],
  );
  return { text: text.trim(), calls };
}

function withoutToolParts(messages: AiMessage[]): AiMessage[] {
  return messages.flatMap(({ role, parts }) => {
    const text = parts
      .map((part) => {
        if ('text' in part) return part.text;
        if ('functionResponse' in part) return `${part.functionResponse.name}: ${JSON.stringify(part.functionResponse.response)}`;
        return '';
      })
      .filter(Boolean)
      .join('\n');
    return text ? [{ role, parts: [{ text }] }] : [];
  });
}

export class GeminiModelProvider implements AiProvider {
  constructor(
    private readonly client: GeminiClient,
    private readonly model: string,
  ) {}

  async generate(messages: AiMessage[], options: AiGenerateOptions): Promise<AiTurn> {
    if (options.tools.length === 0) return this.request(withoutToolParts(messages), options);
    try {
      return await this.request(messages, options);
    } catch (error) {
      const malformed = error instanceof MalformedFunctionCallError;
      if (!malformed && !(error instanceof ApiError && error.status === 400)) throw error;
      logger.warn(
        { model: this.model, reason: malformed ? 'MALFORMED_FUNCTION_CALL' : 400 },
        'Gemini refused the request with tools; retrying without tools',
      );
    }
    const { text } = await this.request(withoutToolParts(messages), { ...options, tools: [] });
    return { text, calls: [] };
  }

  private async request(messages: AiMessage[], { systemInstruction, tools }: AiGenerateOptions): Promise<AiTurn> {
    const response = await this.client.models.generateContent({
      model: this.model,
      contents: messages.map(({ role, parts }) => ({ role, parts: parts.map(toGeminiPart) })),
      config: {
        systemInstruction,
        maxOutputTokens: AI_MAX_OUTPUT_TOKENS,
        ...(tools.length > 0 && {
          tools: [
            {
              functionDeclarations: tools.map(({ name, description, parameters }) => ({
                name,
                description,
                parametersJsonSchema: parameters,
              })),
            },
          ],
        }),
      },
    });
    const turn = readTurn(response);
    if (turn.text || turn.calls.length > 0) return turn;
    if (response.candidates?.[0]?.finishReason === FinishReason.MALFORMED_FUNCTION_CALL) {
      throw new MalformedFunctionCallError();
    }
    throw new Error(`Empty answer from ${this.model}`);
  }
}

export function createGeminiRouter(apiKey: string): AiProvider {
  const client = new GoogleGenAI({ apiKey, apiVersion: 'v1beta' });
  return new AiRouter([AI_PRIMARY_MODEL, AI_FALLBACK_MODEL].map((model) => new GeminiModelProvider(client, model)));
}
