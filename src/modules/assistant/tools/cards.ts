import type { Role } from '../../../database/schema/users.js';
import type { Locale } from '../../../lib/locale.js';
import { translate, type Message } from '../../../lib/messages.js';
import {
  adminScreens,
  doctorScreens,
  patientScreens,
  type AssistantButton,
  type AssistantCard,
  type AssistantScreen,
} from '../assistant.cards.js';
import { screenLabels } from './texts.js';

type ListCard = Extract<AssistantCard, { type: 'list' }>;
export type ListItem = ListCard['items'][number];

const SCREENS_OF: Record<Role, readonly AssistantScreen[]> = {
  patient: [...patientScreens, 'notifications'],
  doctor: [...doctorScreens, 'notifications'],
  admin: [...adminScreens, 'notifications'],
};

export const recordScreens = [
  'patient.reschedule-appointment',
  'patient.reschedule-exam',
  'patient.exam-result',
  'doctor.patient',
  'admin.user',
] as const satisfies readonly AssistantScreen[];

export const isScreenOf = (role: Role, screen: AssistantScreen) => SCREENS_OF[role].includes(screen);

export function navigateButton(screen: AssistantScreen, locale: Locale, id?: string): AssistantButton {
  return {
    label: translate(screenLabels[screen], locale),
    action: { type: 'navigate', screen, ...(id && { params: { id } }) },
  };
}

export function downloadButton(
  label: Message,
  resource: 'exam-result' | 'clinical-document',
  id: string,
  locale: Locale,
): AssistantButton {
  return { label: translate(label, locale), action: { type: 'download', resource, id } };
}

export function buttonsCard(buttons: AssistantButton[]): AssistantCard {
  return { type: 'buttons', buttons };
}

export function present(entries: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(entries).filter(([, value]) => value !== null && value !== undefined));
}

export function listCard(title: Message, empty: Message, items: ListItem[], locale: Locale): AssistantCard {
  return { type: 'list', title: translate(title, locale), items, empty: translate(empty, locale) };
}
