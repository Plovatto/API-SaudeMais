import type { Transaction } from '../database/pg-client.js';
import type { Locale } from './locale.js';

export interface DataExportSubject {
  userId: string;
  locale: Locale;
}

export interface DataExportSection {
  key: string;
  collect: (tx: Transaction, subject: DataExportSubject) => Promise<unknown>;
}

export class DataExportRegistry {
  private readonly sections = new Map<string, DataExportSection>();

  register(...sections: DataExportSection[]): this {
    for (const section of sections) {
      if (this.sections.has(section.key)) throw new Error(`Data export section ${section.key} is already registered`);
      this.sections.set(section.key, section);
    }
    return this;
  }

  async collect(tx: Transaction, subject: DataExportSubject): Promise<Record<string, unknown>> {
    const collected: Record<string, unknown> = {};
    for (const [key, section] of this.sections) collected[key] = await section.collect(tx, subject);
    return collected;
  }
}
