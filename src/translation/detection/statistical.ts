import type { TranslationLanguage } from '../languages.js';
import { emptyScores, type LanguageScores } from '../lexicon/index.js';

type Scorer = (text: string) => Promise<Partial<Record<string, number>>>;

interface LanguageGuess {
  alpha2: string | null;
  possibility: number;
}

interface LanguageIdentifier {
  load(): Promise<unknown>;
  identify(text: string, top: number): Promise<LanguageGuess[]>;
}

interface FastTextModule {
  getLIDModel: () => Promise<LanguageIdentifier>;
}

const ELD_SUBSET = ['pt', 'en', 'es', 'gl', 'ca', 'it', 'fr'];
const FASTTEXT_TOP = 20;
const ELD_SHARPNESS = 4;

let eldScorer: Promise<Scorer | null> | undefined;
let fastTextScorer: Promise<Scorer | null> | undefined;

async function loadEld(): Promise<Scorer | null> {
  try {
    const { eld } = await import('eld/small');
    const detector = eld.newInstance();
    detector.setLanguageSubset(ELD_SUBSET);
    return (text) => {
      const scores = detector.detect(text).getScores();
      return Promise.resolve(
        Object.fromEntries(Object.entries(scores).map(([language, value]) => [language, Math.max(value, 0) ** ELD_SHARPNESS])),
      );
    };
  } catch {
    return null;
  }
}

async function loadFastText(): Promise<Scorer | null> {
  try {
    const { getLIDModel } = (await import('fasttext.wasm.js')) as unknown as FastTextModule;
    const model = await getLIDModel();
    await model.load();
    return async (text) => {
      const results = await model.identify(text.replace(/\s+/gu, ' ').toLowerCase(), FASTTEXT_TOP);
      return Object.fromEntries(results.flatMap((result) => (result.alpha2 ? [[result.alpha2, result.possibility]] : [])));
    };
  } catch {
    return null;
  }
}

function restrict(raw: Partial<Record<string, number>>, candidates: readonly TranslationLanguage[]): LanguageScores | null {
  const scores = emptyScores();
  let total = 0;
  for (const language of candidates) {
    const value = Math.max(raw[language] ?? 0, 0);
    scores[language] = value;
    total += value;
  }
  if (total <= 0) return null;
  for (const language of candidates) scores[language] /= total;
  return scores;
}

async function score(
  scorer: Promise<Scorer | null>,
  text: string,
  candidates: readonly TranslationLanguage[],
): Promise<LanguageScores | null> {
  const run = await scorer;
  if (!run) return null;
  try {
    return restrict(await run(text), candidates);
  } catch {
    return null;
  }
}

export function eldScores(text: string, candidates: readonly TranslationLanguage[]): Promise<LanguageScores | null> {
  eldScorer ??= loadEld();
  return score(eldScorer, text, candidates);
}

export function fastTextScores(text: string, candidates: readonly TranslationLanguage[]): Promise<LanguageScores | null> {
  fastTextScorer ??= loadFastText();
  return score(fastTextScorer, text, candidates);
}
