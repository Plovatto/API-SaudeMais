import type { Locale } from '../../../lib/locale.js';
import { translate, type Message } from '../../../lib/messages.js';
import type { AssistantButton, AssistantResultCard } from '../assistant.cards.js';
import type { ActionProposal } from '../assistant.tools.js';

export function successCard(
  title: Message,
  locale: Locale,
  texts: readonly (Message | string)[] = [],
  buttons: AssistantButton[] = [],
): AssistantResultCard {
  const text = texts.map((part) => (typeof part === 'string' ? part : translate(part, locale))).join(' ');
  return {
    type: 'result',
    tone: 'success',
    title: translate(title, locale),
    ...(text && { text }),
    ...(buttons.length > 0 && { buttons }),
  };
}

export type Field = readonly [Message, string | null | undefined];

export function proposal(
  tool: string,
  args: Record<string, unknown>,
  title: Message,
  fields: readonly Field[],
  locale: Locale,
): ActionProposal {
  return {
    tool,
    args,
    card: {
      title: translate(title, locale),
      fields: fields.flatMap(([label, value]) => (value ? [{ label: translate(label, locale), value }] : [])),
    },
  };
}
