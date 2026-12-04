import type { Locale } from '../../lib/locale.js';
import { titleCaseNames } from '../../translation/protection.js';
import { FreeTextBatch, type FreeTextTranslator } from '../content-translations/content-translations.free-text.js';
import { hashedField, isCacheableLength } from '../content-translations/content-translations.machine.js';
import type { AssistantMessageView } from './assistant.model.js';

type Ask = (text: string) => () => string;

const DISPLAY_KEYS = new Set(['title', 'subtitle', 'meta', 'label', 'text', 'empty', 'value', 'prompt']);
const TABLE_ROWS = 'rows';

function localizeNode(node: unknown, ask: Ask, display: boolean): () => unknown {
  if (typeof node === 'string') return display ? ask(node) : () => node;
  if (Array.isArray(node)) {
    const children = node.map((child) => localizeNode(child, ask, display));
    return () => children.map((child) => child());
  }
  if (typeof node === 'object' && node !== null) {
    const entries = Object.entries(node).map(
      ([key, child]) => [key, localizeNode(child, ask, display || key === TABLE_ROWS || DISPLAY_KEYS.has(key))] as const,
    );
    return () => Object.fromEntries(entries.map(([key, child]) => [key, child()]));
  }
  return () => node;
}

function localizeTree<T>(node: T, ask: Ask): () => T {
  const localized = localizeNode(node, ask, false);
  return () => localized() as T;
}

export async function localizeMessages(
  freeText: FreeTextTranslator,
  messages: readonly AssistantMessageView[],
  locale?: Locale,
): Promise<AssistantMessageView[]> {
  const batch = new FreeTextBatch();
  const localized = messages.map((message) => {
    const ask = (field: string, text: string) => {
      if (!isCacheableLength('assistant_message', field, text)) return () => text;
      const translated = batch.add({
        entity: 'assistant_message',
        id: message.id,
        field,
        text,
        sourceLocale: null,
        protectedTerms: titleCaseNames(text),
      });
      return () => translated() ?? text;
    };
    const text = ask('text', message.text);
    const cards = localizeTree(message.cards, (value) => ask(hashedField('card', value), value));
    const suggestions = message.suggestions.map((suggestion) => ask(hashedField('suggestion', suggestion), suggestion));
    return (): AssistantMessageView => ({
      ...message,
      text: text(),
      cards: cards(),
      suggestions: suggestions.map((suggestion) => suggestion()),
    });
  });
  await batch.translate(freeText, locale);
  return localized.map((finish) => finish());
}
