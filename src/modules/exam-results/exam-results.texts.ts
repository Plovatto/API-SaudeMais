import { currentLocale } from '../../lib/locale-context.js';
import type { FreeTextTranslator } from '../content-translations/content-translations.free-text.js';
import { itemField } from '../content-translations/content-translations.machine.js';
import { knownItem } from './exam-results.glossary.js';
import type { ImageSigner } from './exam-results.images.js';
import type { ExamResult, ExamResultVersion } from './exam-results.model.js';
import type { StoredResult, StoredVersion } from './exam-results.repository.js';
import { formatReferenceRange } from './reference-range.js';

interface OwnedVersion {
  resultId: string;
  version: StoredVersion;
}

export async function localizeVersions(
  freeText: FreeTextTranslator,
  versions: readonly OwnedVersion[],
  signImages: ImageSigner,
): Promise<ExamResultVersion[]> {
  const locale = currentLocale();
  const entries = versions.flatMap(({ resultId, version }) =>
    (version.items ?? []).map((item) => ({ resultId, item, known: knownItem(item.name, locale) })),
  );
  const translated = await freeText.translate(
    entries.map(({ resultId, item, known }) => ({
      entity: 'exam_result',
      id: resultId,
      field: itemField(item.name),
      text: known ? null : item.name,
      sourceLocale: null,
    })),
  );
  const images = await Promise.all(versions.map(({ version }) => signImages(version.images)));
  let index = 0;
  return versions.map(({ version }, position) => ({
    ...version,
    images: images[position] ?? [],
    items:
      version.items?.map((item) => {
        const known = entries[index]?.known ?? null;
        const name = translated[index] ?? item.name;
        index += 1;
        return {
          ...item,
          name: known?.name ?? name,
          referenceRange: formatReferenceRange(item.referenceRange, locale),
          about: known?.about ?? null,
        };
      }) ?? null,
  }));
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
