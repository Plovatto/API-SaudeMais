import type { HashedPrefix } from '../../database/schema/content-translations.js';
import type { Locale } from '../../lib/locale.js';
import { FreeTextBatch, type FreeTextTranslator } from '../content-translations/content-translations.free-text.js';
import { hashedField } from '../content-translations/content-translations.machine.js';
import type { ClinicalDocument } from './clinical-documents.model.js';

type Ask = (field: string, text: string | null) => () => string | null;
type AskItem = (prefix: HashedPrefix<'clinical_document'>, text: string | null) => () => string | null;

type Prescription = Extract<ClinicalDocument, { kind: 'prescription' }>;

function localizePrescription(document: Prescription, askItem: AskItem): () => Prescription {
  const items = document.content.items.map((item) => {
    const medication = askItem('medication', item.medication);
    const dosage = askItem('dosage', item.dosage);
    const instructions = askItem('instructions', item.instructions);
    const quantity = askItem('quantity', item.quantity);
    return () => ({
      ...item,
      medication: medication() ?? item.medication,
      dosage: dosage() ?? item.dosage,
      instructions: instructions(),
      quantity: quantity(),
    });
  });
  return () => ({ ...document, content: { ...document.content, items: items.map((item) => item()) } });
}

const withNote = <D extends ClinicalDocument & { content: { note: string | null } }>(document: D, note: string | null): D => ({
  ...document,
  content: { ...document.content, note },
});

function localizeContent(document: ClinicalDocument, ask: Ask, askItem: AskItem): () => ClinicalDocument {
  switch (document.kind) {
    case 'prescription':
      return localizePrescription(document, askItem);
    case 'certificate':
    case 'attendance_declaration': {
      const note = ask('note', document.content.note);
      return () => withNote(document, note());
    }
  }
}

export async function localizeDocuments(
  freeText: FreeTextTranslator,
  documents: readonly ClinicalDocument[],
  { names = [], locale }: { names?: readonly string[]; locale?: Locale } = {},
): Promise<ClinicalDocument[]> {
  const batch = new FreeTextBatch();
  const localized = documents.map((document) => {
    const ask: Ask = (field, text) =>
      batch.add({
        entity: 'clinical_document',
        id: document.id,
        field,
        text,
        sourceLocale: null,
        authorLocale: document.locale,
        protectedTerms: [document.doctor.fullName, ...names],
      });
    const askItem: AskItem = (prefix, text) => (text === null ? () => null : ask(hashedField(prefix, text), text));
    const revokeReason = ask('revoke_reason', document.revokeReason);
    const content = localizeContent(document, ask, askItem);
    return (): ClinicalDocument => ({ ...content(), revokeReason: revokeReason() });
  });
  await batch.translate(freeText, locale);
  return localized.map((finish) => finish());
}
