import type { HashedPrefix } from '../../database/schema/content-translations.js';
import type { Locale } from '../../lib/locale.js';
import { currentLocale } from '../../lib/locale-context.js';
import { FreeTextBatch, type FreeTextTranslator } from '../content-translations/content-translations.free-text.js';
import { hashedField } from '../content-translations/content-translations.machine.js';
import { knownItem } from './exam-results.glossary.js';
import type { ImageSigner } from './exam-results.images.js';
import type { ExamResult, ExamResultVersion, ResultItemView } from './exam-results.model.js';
import type { StoredItem, StoredResult, StoredVersion } from './exam-results.repository.js';
import { formatReferenceRange } from './reference-range.js';

interface OwnedVersion {
  resultId: string;
  version: StoredVersion;
}

type AskText = (prefix: HashedPrefix<'exam_result'>, text: string | null) => () => string | null;

const LABEL_PREFIXES: ReadonlySet<HashedPrefix<'exam_result'>> = new Set(['item', 'value', 'range']);

function localizeItem(item: StoredItem, locale: Locale, ask: AskText): () => ResultItemView {
  const known = knownItem(item.name, locale);
  const referenceRange = formatReferenceRange(item.referenceRange, locale);
  const name = ask('item', known ? null : item.name);
  const value = ask('value', typeof item.value === 'string' ? item.value : null);
  const range = ask('range', referenceRange === item.referenceRange ? referenceRange : null);
  return () => ({
    ...item,
    name: known?.name ?? name() ?? item.name,
    value: value() ?? item.value,
    referenceRange: range() ?? referenceRange,
    about: known?.about ?? null,
  });
}

export interface LocalizeOptions {
  locale?: Locale;
  namesOnly?: boolean;
}

export async function localizeVersions(
  freeText: FreeTextTranslator,
  versions: readonly OwnedVersion[],
  signImages: ImageSigner,
  { locale = currentLocale(), namesOnly = false }: LocalizeOptions = {},
): Promise<ExamResultVersion[]> {
  const signed = namesOnly ? versions.map(() => []) : await Promise.all(versions.map(({ version }) => signImages(version.images)));
  const batch = new FreeTextBatch();
  const localized = versions.map(({ resultId, version }, index) => {
    const ask: AskText = (prefix, text) =>
      text === null || (namesOnly && prefix !== 'item')
        ? () => text
        : batch.add({
            entity: 'exam_result',
            id: resultId,
            field: hashedField(prefix, text),
            text,
            sourceLocale: null,
            titleCase: LABEL_PREFIXES.has(prefix),
          });
    const report = ask('report', version.report);
    const images = (signed[index] ?? []).map((image) => ({ image, description: ask('image', image.description) }));
    const items = version.items?.map((item) => localizeItem(item, locale, ask)) ?? null;
    return (): ExamResultVersion => ({
      ...version,
      report: report(),
      images: images.map(({ image, description }) => ({ ...image, description: description() ?? image.description })),
      items: items?.map((item) => item()) ?? null,
    });
  });
  await batch.translate(freeText, locale);
  return localized.map((finish) => finish());
}

export async function localizeResults(
  freeText: FreeTextTranslator,
  results: readonly StoredResult[],
  signImages: ImageSigner,
  locale: Locale = currentLocale(),
): Promise<ExamResult[]> {
  const versions = await localizeVersions(
    freeText,
    results.flatMap(({ resultId, current, previous }) =>
      [current, ...previous].map((version) => ({ resultId, version })),
    ),
    signImages,
    { locale },
  );
  let index = 0;
  return results.map(({ resultId: _resultId, booking, previous }) => {
    const [current, ...older] = versions.slice(index, index + previous.length + 1);
    index += previous.length + 1;
    if (!current) throw new Error('Localized result lost its current version');
    return { booking, current, previous: older };
  });
}
