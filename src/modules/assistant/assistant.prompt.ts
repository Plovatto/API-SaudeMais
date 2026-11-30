import type { AssistantMode } from '../../database/schema/assistant.js';
import type { Role } from '../../database/schema/users.js';
import type { Locale } from '../../lib/locale.js';
import { CLINIC_TIME_ZONE } from '../../lib/time.js';
import type { SendAssistantMessageInput } from './assistant.model.js';
import { helpKnowledge } from './knowledge/index.js';
import { reportsGuide } from './reports/reports.prompt.js';

export const LANGUAGE: Record<Locale, string> = { pt: 'Brazilian Portuguese', en: 'English' };

const AUDIENCE: Record<Role, string> = {
  patient: 'a patient using the patient area',
  doctor: 'a doctor using the doctor area',
  admin: 'an administrator using the admin area',
};

const FOCUS: Record<AssistantMode, string> = {
  help: 'Help the user use Saúde+ (appointments, exams, results, profile and notifications) and answer general health questions without diagnosing or prescribing.',
  reports: 'Answer questions about the clinic reports using only aggregated numbers from the report tools.',
};

const now = new Intl.DateTimeFormat('en-US', {
  timeZone: CLINIC_TIME_ZONE,
  dateStyle: 'full',
  timeStyle: 'short',
});

interface PromptInput {
  mode: AssistantMode;
  role: Role;
  locale: Locale;
  at: Date;
  context?: SendAssistantMessageInput['context'];
}

export function systemInstruction({ mode, role, locale, at, context }: PromptInput): string {
  const lines = [
    'You are "Assistente Saúde+", the assistant of the Saúde+ clinic scheduling system.',
    `You are talking to ${AUDIENCE[role]}.`,
    `Current date and time in São Paulo: ${now.format(at)}.`,
    FOCUS[mode],
    'Only talk about Saúde+ and general health. Politely decline anything else.',
    'Never write URLs or e-mail links; screens, downloads and actions are offered as buttons by the tools.',
    'You can only change data through the propose_* tools, which ask the user to confirm. Never say something was done before the user confirms.',
    'Never invent numbers, dates, names or availability: use the tools and say when you do not know.',
    'Keep answers short, in simple markdown (short paragraphs, lists and bold only).',
    `Always answer in ${LANGUAGE[locale]}, the language of the interface.`,
  ];
  lines.push(...helpKnowledge(mode, role, locale));
  if (context?.screen) lines.push(`The user is on the screen "${context.screen}".`);
  if (context?.period) lines.push(`The report page shows the period from ${context.period.from} to ${context.period.to}.`);
  if (mode === 'reports') lines.push(...reportsGuide({ at, period: context?.period }));
  return lines.join('\n');
}
