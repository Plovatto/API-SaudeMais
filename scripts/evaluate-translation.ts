import { createLogger } from '../src/config/create-logger.js';
import type { TranslationLanguage } from '../src/translation/languages.js';
import { TranslationService } from '../src/translation/translation-service.js';
import { createTranslator, type Translator } from '../src/translation/translator.js';
import {
  chrF,
  containsTerm,
  detectionAccuracy,
  loadCorpus,
  segmentAccuracy,
  SHORT_TEXT,
  type CorpusItem,
  type CorpusName,
} from './translation-corpus.js';

interface Row {
  items: number;
  pipeline: number;
  raw: number;
  terms: number;
  termsFound: number;
  rawTermsFound: number;
  milliseconds: number;
}

const percent = (value: number) => `${(value * 100).toFixed(1)}%`;
const megabytes = () => Math.round(process.memoryUsage().rss / 1_048_576);
const failures: string[] = [];
const memory: string[] = [`start ${megabytes()} MB`];
const seenDirections = new Set<string>();

async function reportDetection(name: CorpusName, corpus: CorpusItem[]) {
  const single = corpus.filter((item) => item.language !== 'mixed');
  const long = await detectionAccuracy(single.filter((item) => item.text.length >= SHORT_TEXT));
  const short = await detectionAccuracy(single.filter((item) => item.text.length < SHORT_TEXT));
  const segments = await segmentAccuracy(corpus);
  console.log(`[${name}] detection >= ${SHORT_TEXT} chars: ${long.correct}/${long.total} (${percent(long.rate)})`);
  console.log(`[${name}] detection <  ${SHORT_TEXT} chars: ${short.correct}/${short.total} (${percent(short.rate)})`);
  console.log(`[${name}] mixed sentences: ${segments.correct}/${segments.total}`);
  for (const miss of [...long.misses, ...short.misses, ...segments.misses]) console.log(`  miss ${miss}`);
}

async function evaluate(name: CorpusName, corpus: CorpusItem[], service: TranslationService, translator: Translator) {
  const rows = new Map<string, Row>();
  const termMisses: string[] = [];
  for (const item of corpus) {
    if (!item.references || item.language === null) continue;
    const source = item.language === 'mixed' ? item.authorLocale : item.language;
    for (const [target, reference] of Object.entries(item.references) as [TranslationLanguage, string][]) {
      if (source === target && item.language !== 'mixed') continue;
      const key = `${item.language}->${target}`;
      const row = rows.get(key) ?? { items: 0, pipeline: 0, raw: 0, terms: 0, termsFound: 0, rawTermsFound: 0, milliseconds: 0 };
      const started = performance.now();
      const result = await service.translate(item.text, {
        target,
        authorLocale: item.authorLocale,
        protectedTerms: item.protectedTerms,
      });
      row.milliseconds += performance.now() - started;
      const raw = source === target ? item.text : ((await translator.translate(item.text, source, target)) ?? item.text);
      if (!seenDirections.has(`${source}->${target}`)) {
        seenDirections.add(`${source}->${target}`);
        memory.push(`${source}->${target} ${megabytes()} MB`);
      }
      row.items += 1;
      row.pipeline += chrF(result.text, reference);
      row.raw += chrF(raw, reference);
      for (const term of item.mustContain?.[target] ?? []) {
        row.terms += 1;
        if (containsTerm(raw, term, target)) row.rawTermsFound += 1;
        if (containsTerm(result.text, term, target)) row.termsFound += 1;
        else termMisses.push(`${item.id} ${key} missing ${JSON.stringify(term)}: ${result.text}`);
      }
      rows.set(key, row);
    }
  }
  console.log(`[${name}] translation`);
  console.table(
    Object.fromEntries(
      [...rows].map(([key, row]) => {
        const pipeline = row.pipeline / row.items;
        const raw = row.raw / row.items;
        if (pipeline < raw) failures.push(`${name} ${key}: pipeline chrF ${pipeline.toFixed(1)} < raw ${raw.toFixed(1)}`);
        if (row.termsFound < row.terms) failures.push(`${name} ${key}: verbatim terms ${row.termsFound}/${row.terms}`);
        return [
          key,
          {
            items: row.items,
            'chrF pipeline': pipeline.toFixed(1),
            'chrF raw engine': raw.toFixed(1),
            'verbatim terms': row.terms ? `${row.termsFound}/${row.terms}` : '-',
            'verbatim raw': row.terms ? `${row.rawTermsFound}/${row.terms}` : '-',
            'avg ms': (row.milliseconds / row.items).toFixed(0),
          },
        ];
      }),
    ),
  );
  for (const miss of termMisses) console.log(`  ${miss}`);
}

const corpora: [CorpusName, CorpusItem[]][] = [
  ['golden', loadCorpus('golden')],
  ['heldout', loadCorpus('heldout')],
];
for (const [name, corpus] of corpora) await reportDetection(name, corpus);

const translator = createTranslator(
  {
    TRANSLATION_PROVIDER: 'bergamot',
    TRANSLATION_MODELS_DIR: process.env.TRANSLATION_MODELS_DIR ?? 'translation-models',
    TRANSLATION_IDLE_UNLOAD_MINUTES: 15,
  },
  createLogger({ NODE_ENV: 'production', LOG_LEVEL: 'warn' }),
);
const service = new TranslationService(translator);
for (const [name, corpus] of corpora) await evaluate(name, corpus, service, translator);
console.log(`RSS after first use of each direction: ${memory.join(', ')}`);
await translator.close();

if (failures.length > 0) {
  console.error(`Evaluation failed:\n- ${failures.join('\n- ')}`);
  process.exitCode = 1;
}
