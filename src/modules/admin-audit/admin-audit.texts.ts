import { FreeTextBatch, type FreeTextTranslator } from '../content-translations/content-translations.free-text.js';
import type { AuditLog } from './admin-audit.model.js';

export const translatedMetadataKeys = ['title', 'name'] as const;

export async function localizeAuditLogs(freeText: FreeTextTranslator, logs: readonly AuditLog[]): Promise<AuditLog[]> {
  const batch = new FreeTextBatch();
  const localized = logs.map((log) => {
    const texts = translatedMetadataKeys.map((key) => {
      const value = log.metadata[key];
      const text = typeof value === 'string' ? value : null;
      return [key, batch.add({ entity: 'audit_log', id: log.id, field: key, text, sourceLocale: null })] as const;
    });
    return (): AuditLog => ({
      ...log,
      metadata: {
        ...log.metadata,
        ...Object.fromEntries(texts.map(([key, text]) => [key, text()] as const).filter(([, value]) => value !== null)),
      },
    });
  });
  await batch.translate(freeText);
  return localized.map((finish) => finish());
}
