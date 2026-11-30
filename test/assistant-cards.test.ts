import { describe, expect, it } from 'vitest';
import { mergeCards, type AssistantCard } from '@/modules/assistant/assistant.cards.js';

const list: AssistantCard = { type: 'list', title: 'Próximos agendamentos', items: [] };
const bookings = { label: 'Meus agendamentos', action: { type: 'navigate', screen: 'patient.bookings' } } as const;
const health = { label: 'Minha saúde', action: { type: 'navigate', screen: 'patient.health' } } as const;
const agenda = { label: 'Agenda', action: { type: 'navigate', screen: 'doctor.agenda' } } as const;

describe('reply cards', () => {
  it('drops identical cards and merges every button card into the first one, without repeated actions', () => {
    expect(
      mergeCards([
        list,
        { type: 'buttons', buttons: [bookings, bookings] },
        list,
        { type: 'buttons', buttons: [{ ...bookings, label: 'Ver agendamentos' }, health] },
        { type: 'result', tone: 'info', title: 'Pronto' },
      ]),
    ).toEqual([list, { type: 'buttons', buttons: [bookings, health] }, { type: 'result', tone: 'info', title: 'Pronto' }]);
  });

  it('keeps the card list as is when nothing repeats', () => {
    const cards: AssistantCard[] = [{ type: 'buttons', buttons: [agenda] }, list];
    expect(mergeCards(cards)).toEqual(cards);
    expect(mergeCards([{ type: 'buttons', buttons: [] }])).toEqual([]);
  });
});
