import { translationLanguages, type TranslationLanguage } from '../languages.js';
import { emptyScores, isKnownWord, lexiconScores, type LanguageScores } from '../lexicon/index.js';
import { protectedSpans, stripSpans } from '../protection.js';
import { isShouting, sentenceCase, words } from '../text.js';
import { eldScores, fastTextScores } from './statistical.js';

export interface DetectionOptions {
  authorLocale?: TranslationLanguage | undefined;
  tieBreaker?: TranslationLanguage | undefined;
  titleCase?: boolean | undefined;
  candidates?: readonly TranslationLanguage[] | undefined;
  protectedTerms?: readonly string[] | undefined;
}

export interface DetectedLanguage {
  language: TranslationLanguage;
  confidence: number;
}

const NEUTRAL_WORDS = new Set(['ok', 'okay', 'covid', 'hmm', 'hm', 'uh', 'ah', 'oh', 'eh', 'lol', 'xd']);
const LAUGHTER = /^(?:k{2,}|(?:ha){2,}h?|(?:he){2,}h?|(?:rs)+|(?:ja){2,})$/iu;
const HONORIFICS = new Set(['dr', 'dra', 'drs', 'sr', 'sra', 'mr', 'mrs', 'ms', 'prof', 'profa']);
const MIN_LETTERS = 2;
const MAX_ANALYSED_LENGTH = 5000;
const MIN_LETTERS_AROUND_PROTECTED = 3;
const SHORT_TEXT = 20;
const MEDIUM_TEXT = 60;
const LEXICON_WEIGHT = 2.5;
const TIE_MARGIN = 0.08;

function isCapitalized(word: string): boolean {
  const first = word.charAt(0);
  return first !== first.toLowerCase();
}

function meaningfulWords(text: string): string[] {
  return words(text).filter((word) => {
    const lower = word.toLowerCase();
    return !NEUTRAL_WORDS.has(lower) && !LAUGHTER.test(lower) && !HONORIFICS.has(lower);
  });
}

function looksLikeProperNames(found: readonly string[]): boolean {
  return found.every(isCapitalized) && found.some((word) => !isKnownWord(word));
}

interface Content {
  stripped: string;
  letters: number;
}

function translatableContent(original: string, protectedTerms: readonly string[] = [], titleCase = false): Content | null {
  const text = isShouting(original) ? sentenceCase(original) : original;
  const spans = protectedSpans(text, protectedTerms);
  const stripped = stripSpans(text, spans);
  const found = meaningfulWords(stripped);
  const letters = found.join('').length;
  const minimum = spans.length > 0 ? MIN_LETTERS_AROUND_PROTECTED : MIN_LETTERS;
  if (letters < minimum || (!titleCase && looksLikeProperNames(found))) return null;
  return { stripped, letters };
}

export function isTranslatable(text: string, protectedTerms: readonly string[] = [], titleCase = false): boolean {
  return translatableContent(text, protectedTerms, titleCase) !== null;
}

interface Vote {
  scores: LanguageScores;
  weight: number;
}

function priorWeight(letters: number): number {
  if (letters < SHORT_TEXT) return 0.8;
  return letters < MEDIUM_TEXT ? 0.5 : 0.3;
}

function statisticalWeight(letters: number): number {
  if (letters < SHORT_TEXT) return 0.3;
  return letters < MEDIUM_TEXT ? 0.8 : 1.2;
}

function lexiconVote(text: string, candidates: readonly TranslationLanguage[]): Vote | null {
  const scores = lexiconScores(text, candidates);
  const total = candidates.reduce((sum, language) => sum + scores[language], 0);
  if (total <= 0) return null;
  const normalized = emptyScores();
  for (const language of candidates) normalized[language] = scores[language] / total;
  return { scores: normalized, weight: LEXICON_WEIGHT * Math.min(1, total) };
}

function oneHot(language: TranslationLanguage): LanguageScores {
  const scores = emptyScores();
  scores[language] = 1;
  return scores;
}

function ranked(votes: readonly Vote[], candidates: readonly TranslationLanguage[]) {
  const totals = emptyScores();
  for (const vote of votes) for (const language of candidates) totals[language] += vote.scores[language] * vote.weight;
  const weight = votes.reduce((sum, vote) => sum + vote.weight, 0);
  return {
    weight,
    order: [...candidates].sort((a, b) => totals[b] - totals[a]).map((language) => ({ language, score: totals[language] })),
  };
}

export async function detectLanguage(text: string, options: DetectionOptions = {}): Promise<DetectedLanguage | null> {
  const candidates = options.candidates?.length ? options.candidates : translationLanguages;
  const content = translatableContent(text.slice(0, MAX_ANALYSED_LENGTH), options.protectedTerms, options.titleCase);
  if (content === null) return null;
  const { stripped, letters } = content;
  const prior = options.authorLocale && candidates.includes(options.authorLocale) ? options.authorLocale : undefined;
  const [eld, fastText] = await Promise.all([eldScores(stripped, candidates), fastTextScores(stripped, candidates)]);
  const votes: Vote[] = [];
  const lexicon = lexiconVote(stripped, candidates);
  if (lexicon) votes.push(lexicon);
  if (eld) votes.push({ scores: eld, weight: statisticalWeight(letters) });
  if (fastText) votes.push({ scores: fastText, weight: statisticalWeight(letters) });
  if (prior) votes.push({ scores: oneHot(prior), weight: priorWeight(letters) });
  if (votes.length === 0) return null;
  const { weight, order } = ranked(votes, candidates);
  const [best, second] = order;
  if (!best || weight <= 0) return null;
  const confidence = best.score / weight;
  const margin = (best.score - (second?.score ?? 0)) / weight;
  const tie = prior ?? (options.tieBreaker && candidates.includes(options.tieBreaker) ? options.tieBreaker : undefined);
  if (margin < TIE_MARGIN && tie) return { language: tie, confidence };
  return { language: best.language, confidence };
}
