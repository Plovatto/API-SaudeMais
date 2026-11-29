import type { TranslationService } from '../../translation/index.js';
import type { SuggestTranslationInput, TranslationSuggestion } from './content-translations.model.js';

export class ContentTranslationsService {
  constructor(private readonly translation: TranslationService) {}

  async suggest({ text, from, to }: SuggestTranslationInput): Promise<TranslationSuggestion> {
    const outcome = await this.translation.translate(text, { target: to, authorLocale: from });
    return { text: outcome.translated ? outcome.text : null, from: outcome.source };
  }
}
