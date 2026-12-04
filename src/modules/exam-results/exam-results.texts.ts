import type { HashedPrefix } from '../../database/schema/content-translations.js';
import type { Locale } from '../../lib/locale.js';
import { currentLocale } from '../../lib/locale-context.js';
import { FreeTextBatch, type FreeTextTranslator } from '../content-translations/content-translations.free-text.js';
import { hashedField } from '../content-translations/content-translations.machine.js';
import { knownItem } from './exam-results.glossary.js';
import type { ImageSigner } from './exam-results.images.js';
import type { ExamResult, ExamResultVersion, ResultImageView, ResultItemView } from './exam-results.model.js';
import type { StoredItem, StoredResult, StoredVersion } from './exam-results.repository.js';
import { formatReferenceRange } from './reference-range.js';

interface OwnedVersion {
  resultId: string;
  version: StoredVersion;
}

type AskText = (prefix: HashedPrefix<'exam_result'>, text: string | null) => () => string | null;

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

export async function localizeVersions(
  freeText: FreeTextTranslator,
  versions: readonly OwnedVersion[],
  signImages: ImageSigner,
): Promise<ExamResultVersion[]> {
  const locale = currentLocale();
  const batch = new FreeTextBatch();
  const localized = versions.map(({ resultId, version }) => {
    const ask: AskText = (prefix, text) =>
      text === null
        ? () => null
        : batch.add({ entity: 'exam_result', id: resultId, field: hashedField(prefix, text), text, sourceLocale: null });
    const report = ask('report', version.report);
    const descriptions = version.images.map((image) => ask('image', image.description));
    const items = version.items?.map((item) => localizeItem(item, locale, ask)) ?? null;
    return (images: readonly ResultImageView[]): ExamResultVersion => ({
      ...version,
      report: report(),
      images: images.map((image, index) => ({ ...image, description: descriptions[index]?.() ?? image.description })),
      items: items?.map((item) => item()) ?? null,
    });
  });
  const [signed] = await Promise.all([
    Promise.all(versions.map(({ version }) => signImages(version.images))),
    batch.translate(freeText, locale),
  ]);
  return localized.map((finish, index) => finish(signed[index] ?? []));
}

export async function localizeResults(
  freeText: FreeTextTranslator,
  results: readonly StoredResult[],
  signImages: ImageSigner,
): Promise<ExamResult[]> {
  const versions = await localizeVersions(
    freeText,
    results.flatMap(({ resultId, current, previous }) =>
      [current, ...previous].map((version) => ({ resultId, version })),
    ),
    signImages,
  );
  let index = 0;
  return results.map(({ resultId: _resultId, booking, previous }) => {
    const [current, ...older] = versions.slice(index, index + previous.length + 1);
    index += previous.length + 1;
    if (!current) throw new Error('Localized result lost its current version');
    return { booking, current, previous: older };
  });
}
