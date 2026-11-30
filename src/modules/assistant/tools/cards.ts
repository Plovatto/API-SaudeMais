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
import { patientIdentityIncomplete } from '../../bookings/bookings.messages.js';
import { scheduleMessages } from '../../doctor-schedule/doctor-schedule.messages.js';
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

const recordScreenSet: ReadonlySet<AssistantScreen> = new Set(recordScreens);

export function navigableScreensOf(role: Role): [AssistantScreen, ...AssistantScreen[]] {
  const [first = 'notifications', ...others] = SCREENS_OF[role].filter((screen) => !recordScreenSet.has(screen));
  return [first, ...others];
}

export function navigateButton(screen: AssistantScreen, locale: Locale, id?: string): AssistantButton {
  return {
    label: translate(screenLabels[screen], locale),
    action: { type: 'navigate', screen, ...(id && { params: { id } }) },
  };
}

const FIX_SCREENS: Readonly<Record<string, AssistantScreen>> = {
  [patientIdentityIncomplete.code]: 'patient.profile',
  [scheduleMessages.timeOffExists.code]: 'doctor.availability',
};

export function fixButtons(code: string, role: Role, locale: Locale): AssistantButton[] {
  const screen = FIX_SCREENS[code];
  return screen && SCREENS_OF[role].includes(screen) ? [navigateButton(screen, locale)] : [];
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
