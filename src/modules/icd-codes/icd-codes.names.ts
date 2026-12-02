import type { Locale } from '../../lib/locale.js';
import type { FreeTextTranslator } from '../content-translations/content-translations.free-text.js';

export const ICD_NAME_LOCALE: Locale = 'pt';

interface NamedIcd {
  id: string;
  name: string;
}

export async function translateIcdNames<T extends NamedIcd>(freeText: FreeTextTranslator, icds: readonly T[]): Promise<T[]> {
  const names = await freeText.translate(
    icds.map(({ id, name }) => ({
      entity: 'icd_code' as const,
      id,
      field: 'name',
      text: name,
      sourceLocale: ICD_NAME_LOCALE,
    })),
  );
  return icds.map((icd, index) => ({ ...icd, name: names[index] ?? icd.name }));
}

export async function translateIcdsOf<T extends { icd: NamedIcd }>(freeText: FreeTextTranslator, rows: readonly T[]): Promise<T[]> {
  const icds = await translateIcdNames(
    freeText,
    rows.map(({ icd }) => icd),
  );
  return rows.map((row, index) => ({ ...row, icd: icds[index] ?? row.icd }));
}
