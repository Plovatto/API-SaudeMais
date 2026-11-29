import type { Logger } from 'pino';
import { systemClock, type Clock } from '../lib/clock.js';
import { TranslationService } from './translation-service.js';
import { createTranslator, type TranslatorConfig } from './translator.js';

export { detectLanguage, isTranslatable, type DetectedLanguage, type DetectionOptions } from './detection/detect-language.js';
export {
  builtInEntries,
  builtInGlossary,
  builtInGlossarySource,
  Glossary,
  mergeGlossary,
  type GlossaryEntry,
  type GlossaryOverride,
  type GlossarySource,
} from './glossary/index.js';
export { isTranslationLanguage, translationLanguages, type TranslationLanguage } from './languages.js';
export { TranslationService, type TranslateOptions, type TranslationOutcome } from './translation-service.js';
export { createTranslator, noneTranslator, type Translator, type TranslatorConfig } from './translator.js';

export function createTranslationService(config: TranslatorConfig, logger: Logger, clock: Clock = systemClock) {
  return new TranslationService(createTranslator(config, logger, clock));
}
