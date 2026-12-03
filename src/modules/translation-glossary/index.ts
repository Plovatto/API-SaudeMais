import type { Database } from '../../database/pg-client.js';
import type { Clock } from '../../lib/clock.js';
import { TranslationGlossaryRepository } from './translation-glossary.repository.js';
import { GlossaryStore } from './translation-glossary.store.js';

interface TranslationGlossaryModuleDeps {
  db: Database;
  clock: Clock;
}

export function createTranslationGlossaryModule({ db, clock }: TranslationGlossaryModuleDeps) {
  return { store: new GlossaryStore(new TranslationGlossaryRepository(db), clock) };
}
