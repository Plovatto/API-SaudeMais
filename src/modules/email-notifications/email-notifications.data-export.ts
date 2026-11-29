import { asc, eq } from 'drizzle-orm';
import { emailPreferences } from '../../database/schema/email-preferences.js';
import type { DataExportSection } from '../../lib/data-export.js';

export const emailPreferencesDataExport: DataExportSection = {
  key: 'emailPreferences',
  collect: (tx, { userId }) =>
    tx
      .select({ topic: emailPreferences.topic, enabled: emailPreferences.enabled, updatedAt: emailPreferences.updatedAt })
      .from(emailPreferences)
      .where(eq(emailPreferences.userId, userId))
      .orderBy(asc(emailPreferences.topic)),
};
