import { describe, expect, it } from 'vitest';
import { replayWindow, stripUrls, toAiMessages, type ReplayedMessage } from '@/modules/assistant/assistant.history.js';
import type { AssistantMessageView } from '@/modules/assistant/assistant.model.js';
import { localizeMessages } from '@/modules/assistant/assistant.texts.js';
import type { FreeText, FreeTextTranslator } from '@/modules/content-translations/content-translations.free-text.js';
import { hashedField } from '@/modules/content-translations/content-translations.machine.js';
import { KeyedLock } from '@/lib/keyed-lock.js';

const call = { functionCall: { id: 'c1', name: 'suggest_replies', args: {} } };
const response = { functionResponse: { id: 'c1', name: 'suggest_replies', response: { ok: true } } };

describe('stripUrls', () => {
  it.each([
    ['Acesse https://golpe.example/pagar?x=1 agora', 'Acesse agora'],
    ['Veja [o site](http://x.example/a) e siga', 'Veja o site e siga'],
    ['Entre em www.site.example.', 'Entre em.'],
    ['HTTPS://CAIXA.EXAMPLE alto', 'alto'],
    ['Escreva para contato@www.saude.example', 'Escreva para contato@www.saude.example'],
    ['Sem links aqui.', 'Sem links aqui.'],
    ['Clique [aqui](//golpe.example/pagar) já', 'Clique aqui já'],
    ['Abra [isto](javascript:alert(1)) agora', 'Abra isto agora'],
    ['Veja [a tela](/admin/users) depois', 'Veja a tela depois'],
    ['Foto ![logo](https://img.example/a.png) ok', 'Foto logo ok'],
    ['Entre em <https://golpe.example/a> hoje', 'Entre em hoje'],
    ['Veja [o site][1] hoje\n\n[1]: https://golpe.example', 'Veja o site hoje'],
  ])('turns %j into %j', (input, output) => {
    expect(stripUrls(input)).toBe(output);
  });

  it('keeps line breaks of markdown lists', () => {
    expect(stripUrls('- um https://a.example\n- dois')).toBe('- um\n- dois');
  });
});

describe('replayWindow', () => {
  const message = (author: 'user' | 'model', hidden: boolean, label: string): ReplayedMessage & { label: string } => ({
    author,
    hidden,
    parts: hidden ? [author === 'model' ? call : response] : [{ text: label }],
    label,
  });

  it('starts at the first visible user message, never in the middle of a tool exchange', () => {
    const rows = [
      message('user', true, 'resposta de ferramenta'),
      message('model', false, 'resposta'),
      message('user', false, 'pergunta'),
      message('model', true, 'chamada'),
      message('user', true, 'retorno'),
      message('model', false, 'final'),
    ];

    expect(replayWindow(rows).map(({ label }) => label)).toEqual(['pergunta', 'chamada', 'retorno', 'final']);
    expect(replayWindow(rows.slice(0, 2))).toEqual([]);
  });
});

describe('toAiMessages', () => {
  it('merges consecutive messages of the same author and skips empty ones', () => {
    expect(
      toAiMessages([
        { author: 'model', parts: [{ text: 'Consulta agendada' }] },
        { author: 'model', parts: [{ text: '' }] },
        { author: 'model', parts: [call] },
        { author: 'user', parts: [response] },
        { author: 'user', parts: [{ text: 'Obrigada' }] },
      ]),
    ).toEqual([
      { role: 'model', parts: [{ text: 'Consulta agendada' }, call] },
      { role: 'user', parts: [response, { text: 'Obrigada' }] },
    ]);
  });
});

describe('KeyedLock', () => {
  it('lets one holder per key at a time and releases once', () => {
    const lock = new KeyedLock();
    const release = lock.tryAcquire('a');

    expect(release).not.toBeNull();
    expect(lock.tryAcquire('a')).toBeNull();
    expect(lock.tryAcquire('b')).not.toBeNull();
    release?.();
    release?.();
    expect(lock.tryAcquire('a')).not.toBeNull();
  });
});

describe('localizeMessages', () => {
  const MESSAGE_ID = '0190a5d2-7c1e-7b3a-9f4d-2e8b6c1a5f30';
  const message: AssistantMessageView = {
    id: MESSAGE_ID,
    author: 'model',
    text: 'Você tem uma consulta amanhã.',
    cards: [
      {
        type: 'list',
        title: 'Próximos agendamentos',
        items: [
          {
            id: 'booking-1',
            title: 'Cardiologia',
            badge: { label: 'Confirmada', tone: 'success' },
            buttons: [{ label: 'Ver agendamento', action: { type: 'navigate', screen: 'patient.bookings', params: { id: 'booking-1' } } }],
          },
        ],
      },
      {
        type: 'table',
        title: 'Consultas por especialidade',
        columns: [{ key: 'specialty', label: 'Especialidade' }, { key: 'total', label: 'Total', format: 'count' }],
        rows: [{ specialty: 'Cardiologia', total: 3 }],
      },
    ],
    suggestions: ['Remarcar'],
    createdAt: '2026-11-20T12:00:00.000Z',
  };

  it('translates every visible text of the reply and keeps keys, identifiers, screens and numbers', async () => {
    const asked: FreeText[] = [];
    const freeText = {
      translate: (texts: readonly FreeText[]) => {
        asked.push(...texts);
        return Promise.resolve(texts.map((item) => item.text && `[en] ${item.text}`));
      },
    } as unknown as FreeTextTranslator;

    const [localized] = await localizeMessages(freeText, [message], 'en');

    expect(localized).toEqual({
      ...message,
      text: '[en] Você tem uma consulta amanhã.',
      cards: [
        {
          type: 'list',
          title: '[en] Próximos agendamentos',
          items: [
            {
              id: 'booking-1',
              title: '[en] Cardiologia',
              badge: { label: '[en] Confirmada', tone: 'success' },
              buttons: [
                { label: '[en] Ver agendamento', action: { type: 'navigate', screen: 'patient.bookings', params: { id: 'booking-1' } } },
              ],
            },
          ],
        },
        {
          type: 'table',
          title: '[en] Consultas por especialidade',
          columns: [{ key: 'specialty', label: '[en] Especialidade' }, { key: 'total', label: '[en] Total', format: 'count' }],
          rows: [{ specialty: '[en] Cardiologia', total: 3 }],
        },
      ],
      suggestions: ['[en] Remarcar'],
    });
    expect(asked.every((item) => item.entity === 'assistant_message' && item.id === MESSAGE_ID)).toBe(true);
    expect(asked.map((item) => item.field)).toEqual(
      expect.arrayContaining(['text', hashedField('card', 'Confirmada'), hashedField('suggestion', 'Remarcar')]),
    );
  });
});
