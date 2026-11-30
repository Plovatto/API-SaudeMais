import type { AssistantAuthor } from '../../database/schema/assistant.js';
import type { AiMessage, AiPart } from '../../lib/ai/provider.js';

export interface ReplayedMessage {
  author: AssistantAuthor;
  hidden: boolean;
  parts: AiPart[];
}

const MARKDOWN_LINK = /\[([^\]]*)\]\((?:https?:\/\/|www\.)[^)]*\)/gi;
const BARE_URL = /(?<![\w@.-])(?:https?:\/\/|www\.)[^\s<>()[\]]*[^\s<>()[\].,;:!?'"]/gi;

export function stripUrls(text: string): string {
  return text
    .replace(MARKDOWN_LINK, '$1')
    .replace(BARE_URL, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+([.,;:!?])/g, '$1')
    .replace(/[ \t]+$/gm, '')
    .trim();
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
