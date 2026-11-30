import { ApiError, FinishReason, GenerateContentResponse, type GenerateContentParameters } from '@google/genai';
import { describe, expect, it, vi } from 'vitest';
import { AI_FALLBACK_MODEL, AI_PRIMARY_MODEL, GeminiModelProvider, type GeminiClient } from '@/lib/ai/gemini.js';
import { AiRouter, type AiMessage, type AiProvider } from '@/lib/ai/provider.js';

function response(parts: Record<string, unknown>[], finishReason = FinishReason.STOP) {
  return Object.assign(new GenerateContentResponse(), {
    candidates: [{ content: { role: 'model', parts }, finishReason }],
  });
}

function clientAnswering(...answers: (GenerateContentResponse | Error)[]) {
  const requests: GenerateContentParameters[] = [];
  const client: GeminiClient = {
    models: {
      generateContent: (params) => {
        requests.push(params);
        const next = answers.shift();
        if (!next) throw new Error('No more answers');
        return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
      },
    },
  };
  return { client, requests };
}

const tool = { name: 'suggest_replies', description: 'Sugere respostas.', parameters: { type: 'object' } };
const history: AiMessage[] = [
  { role: 'user', parts: [{ text: 'Oi' }] },
  { role: 'model', parts: [{ functionCall: { id: 'c1', name: 'suggest_replies', args: { items: ['a'] } } }] },
  { role: 'user', parts: [{ functionResponse: { id: 'c1', name: 'suggest_replies', response: { ok: true } } }] },
];

describe('GeminiModelProvider', () => {
  it('sends the model, system instruction, parts and tool declarations and reads text and calls', async () => {
    const { client, requests } = clientAnswering(
      response([
        { text: 'Olá! ' },
        { functionCall: { id: 'c2', name: 'suggest_replies', args: { items: ['Ver'] } }, thoughtSignature: 'sig' },
      ]),
    );
    const provider = new GeminiModelProvider(client, AI_PRIMARY_MODEL);

    const turn = await provider.generate(history, { systemInstruction: 'Seja breve.', tools: [tool] });

    expect(turn).toEqual({
      text: 'Olá!',
      calls: [{ id: 'c2', name: 'suggest_replies', args: { items: ['Ver'] }, thoughtSignature: 'sig' }],
    });
    expect(requests[0]).toMatchObject({
      model: AI_PRIMARY_MODEL,
      contents: [
        { role: 'user', parts: [{ text: 'Oi' }] },
        { role: 'model', parts: [{ functionCall: { id: 'c1', name: 'suggest_replies', args: { items: ['a'] } } }] },
        { role: 'user', parts: [{ functionResponse: { id: 'c1', name: 'suggest_replies', response: { ok: true } } }] },
      ],
      config: {
        systemInstruction: 'Seja breve.',
        tools: [{ functionDeclarations: [{ name: 'suggest_replies', description: 'Sugere respostas.', parametersJsonSchema: { type: 'object' } }] }],
      },
    });
  });

  it('retries without tools, flattening tool parts into text, when the call comes back malformed', async () => {
    const { client, requests } = clientAnswering(
      response([], FinishReason.MALFORMED_FUNCTION_CALL),
      response([{ text: 'Resposta simples' }]),
    );

    const turn = await new GeminiModelProvider(client, AI_PRIMARY_MODEL).generate(history, {
      systemInstruction: '',
      tools: [tool],
    });

    expect(turn).toEqual({ text: 'Resposta simples', calls: [] });
    expect(requests[1]?.config?.tools).toBeUndefined();
    expect(requests[1]?.contents).toEqual([
      { role: 'user', parts: [{ text: 'Oi' }] },
      { role: 'user', parts: [{ text: 'suggest_replies: {"ok":true}' }] },
    ]);
  });

  it('flattens tool parts into text when no tools are offered', async () => {
    const { client, requests } = clientAnswering(response([{ text: 'Final' }]));

    await new GeminiModelProvider(client, AI_PRIMARY_MODEL).generate(history, { systemInstruction: '', tools: [] });

    expect(requests[0]?.contents).toEqual([
      { role: 'user', parts: [{ text: 'Oi' }] },
      { role: 'user', parts: [{ text: 'suggest_replies: {"ok":true}' }] },
    ]);
  });

  it('retries without tools when the API refuses the request with 400', async () => {
    const { client } = clientAnswering(
      new ApiError({ message: 'bad schema', status: 400 }),
      response([{ text: 'Sem ferramentas' }]),
    );

    await expect(
      new GeminiModelProvider(client, AI_PRIMARY_MODEL).generate(history, { systemInstruction: '', tools: [tool] }),
    ).resolves.toEqual({ text: 'Sem ferramentas', calls: [] });
  });

  it('fails on other errors and on empty answers', async () => {
    const quota = new ApiError({ message: 'quota', status: 429 });
    await expect(
      new GeminiModelProvider(clientAnswering(quota).client, AI_PRIMARY_MODEL).generate(history, {
        systemInstruction: '',
        tools: [tool],
      }),
    ).rejects.toBe(quota);
    await expect(
      new GeminiModelProvider(clientAnswering(response([])).client, AI_PRIMARY_MODEL).generate(history, {
        systemInstruction: '',
        tools: [],
      }),
    ).rejects.toThrow(/empty/i);
  });

  it('reads the answer from the text parts, skipping thoughts, without the SDK warning about tool calls', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { client } = clientAnswering(
      response([
        { text: 'pensando', thought: true },
        { text: 'Vou ' },
        { text: 'olhar.', thoughtSignature: 'sig-text' },
        { functionCall: { id: 'c3', name: 'suggest_replies', args: {} } },
      ]),
    );

    const turn = await new GeminiModelProvider(client, AI_PRIMARY_MODEL).generate(history, {
      systemInstruction: '',
      tools: [tool],
    });

    expect(turn.text).toBe('Vou olhar.');
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('AiRouter', () => {
  const answer = { text: 'ok', calls: [] };

  it('falls back to the next provider on any error of the first', async () => {
    const primary: AiProvider = { generate: vi.fn().mockRejectedValue(new Error('quota')) };
    const generate = vi.fn().mockResolvedValue(answer);

    await expect(
      new AiRouter([primary, { generate }]).generate(history, { systemInstruction: '', tools: [] }),
    ).resolves.toBe(answer);
    expect(generate).toHaveBeenCalledWith(history, { systemInstruction: '', tools: [] });
  });

  it('does not call the fallback when the first answers and rethrows the last error when all fail', async () => {
    const generate = vi.fn().mockResolvedValue(answer);
    await new AiRouter([{ generate: vi.fn().mockResolvedValue(answer) }, { generate }]).generate(history, {
      systemInstruction: '',
      tools: [],
    });
    expect(generate).not.toHaveBeenCalled();

    const last = new Error('second');
    await expect(
      new AiRouter([
        { generate: vi.fn().mockRejectedValue(new Error('first')) },
        { generate: vi.fn().mockRejectedValue(last) },
      ]).generate(history, { systemInstruction: '', tools: [] }),
    ).rejects.toBe(last);
  });

  it('uses the lite models in order', () => {
    expect([AI_PRIMARY_MODEL, AI_FALLBACK_MODEL]).toEqual(['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']);
  });
});
