import { describe, expect, it } from 'vitest';
import { mergeCards, type AssistantCard } from '@/modules/assistant/assistant.cards.js';
import { fixButtons } from '@/modules/assistant/tools/cards.js';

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

describe('fix buttons', () => {
  it('maps error codes to the screen of the area that fixes them', () => {
    expect(fixButtons('TIME_OFF_EXISTS', 'doctor', 'en')).toEqual([
      { label: 'Office hours', action: { type: 'navigate', screen: 'doctor.availability' } },
    ]);
    expect(fixButtons('PATIENT_IDENTITY_INCOMPLETE', 'doctor', 'pt')).toEqual([]);
    expect(fixButtons('SLOT_TAKEN', 'patient', 'pt')).toEqual([]);
  });
});
