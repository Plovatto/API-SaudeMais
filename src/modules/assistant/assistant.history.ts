import type { AssistantAuthor } from '../../database/schema/assistant.js';
import type { AiMessage, AiPart } from '../../lib/ai/provider.js';
import { withoutUntrustedMarks } from './assistant.untrusted.js';

export interface ReplayedMessage {
  author: AssistantAuthor;
  hidden: boolean;
  parts: AiPart[];
}

const REFERENCE_DEFINITION = /^[ \t]{0,3}\[[^\]]+\]:[ \t]*\S.*$/gm;
const INLINE_LINK = /!?\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g;
const REFERENCE_LINK = /!?\[([^\]]*)\]\[[^\]]*\]/g;
const AUTOLINK = /<[a-z][a-z\d+.-]{1,31}:[^\s<>]*>/gi;
const BARE_URL = /(?<![\w@.-])(?:https?:\/\/|www\.)[^\s<>()[\]]*[^\s<>()[\].,;:!?'"]/gi;

export function stripUrls(text: string): string {
  return text
    .replace(REFERENCE_DEFINITION, '')
    .replace(INLINE_LINK, '$1')
    .replace(REFERENCE_LINK, '$1')
    .replace(AUTOLINK, '')
    .replace(BARE_URL, '')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+([.,;:!?])/g, '$1')
    .replace(/[ \t]+$/gm, '')
    .trim();
}

export const plainModelText = (text: string): string => stripUrls(withoutUntrustedMarks(text));

const NESTED_LIST_ITEM = /^[ \t]+(?:[-*+]|\d+[.)])[ \t]+/gm;

export function flattenLists(text: string): string {
  return text.replace(NESTED_LIST_ITEM, '- ');
}

export function replayWindow<T extends ReplayedMessage>(chronological: T[]): T[] {
  const start = chronological.findIndex((message) => message.author === 'user' && !message.hidden);
  return start < 0 ? [] : chronological.slice(start);
}

const hasContent = (part: AiPart) => !('text' in part) || part.text.length > 0;

export function toAiMessages(messages: Pick<ReplayedMessage, 'author' | 'parts'>[]): AiMessage[] {
  const merged: AiMessage[] = [];
  for (const { author, parts } of messages) {
    const content = parts.filter(hasContent);
    if (content.length === 0) continue;
    const last = merged.at(-1);
    if (last?.role === author) last.parts.push(...content);
    else merged.push({ role: author, parts: [...content] });
  }
  return merged;
}
