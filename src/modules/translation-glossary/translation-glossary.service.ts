import type { Transaction } from '../../database/pg-client.js';
import { MAX_GLOSSARY_ENTRIES } from '../../database/schema/translation-glossary.js';
import { invalidData, notFound, unprocessable, unprocessableField } from '../../lib/app-error.js';
import { recordAudit, type Actor } from '../../lib/audit.js';
import { withConstraintConflicts } from '../../lib/constraint-conflicts.js';
import type { Page } from '../../lib/pagination.js';
import { builtInEntries, type GlossaryEntry } from '../../translation/index.js';
import { fold } from '../../translation/text.js';
import {
  entryNotFound,
  GLOSSARY_LIMIT_CODE,
  glossaryLimit,
  reactivateWithTerms,
  termsNotAllowed,
  termsRequired,
  uniqueConflicts,
  unknownBuiltIn,
} from './translation-glossary.messages.js';
import type {
  CreateGlossaryEntryInput,
  GlossaryItem,
  GlossaryPageQuery,
  UpdateGlossaryEntryInput,
} from './translation-glossary.model.js';
import type { StoredEntry, TranslationGlossaryRepository } from './translation-glossary.repository.js';
import { toGlossaryEntry, toGlossaryTerms, type GlossaryStore } from './translation-glossary.store.js';

const entityType = 'translation_glossary';

function itemOf(entry: StoredEntry): GlossaryItem {
  const builtIn = entry.builtInKey === null ? undefined : builtInEntries.get(entry.builtInKey);
  const origin = entry.builtInKey === null ? 'custom' : builtIn ? 'override' : 'orphaned';
  return {
    id: entry.id,
    builtInKey: entry.builtInKey,
    origin,
    active: entry.active,
    terms: entry.terms,
    builtIn: builtIn ? toGlossaryTerms(builtIn) : null,
    updatedAt: entry.updatedAt.toISOString(),
  };
}

function builtInItem(key: string, entry: GlossaryEntry): GlossaryItem {
  const terms = toGlossaryTerms(entry);
  return { id: null, builtInKey: key, origin: 'built_in', active: true, terms, builtIn: terms, updatedAt: null };
}

const allTerms = ({ terms, builtIn }: GlossaryItem) =>
  [terms, builtIn].flatMap((group) => (group ? [...group.pt, ...group.en, ...group.es] : []));

const sortKey = (item: GlossaryItem) => fold((item.terms ?? item.builtIn)?.pt[0] ?? '');

function auditTerm(entry: Pick<StoredEntry, 'terms' | 'builtInKey'>) {
  return { builtInKey: entry.builtInKey, term: entry.terms?.pt[0] ?? null };
}

export class TranslationGlossaryService {
  constructor(
    private readonly repository: TranslationGlossaryRepository,
    private readonly store: GlossaryStore,
  ) {}

  async page({ search, origin, page, pageSize }: GlossaryPageQuery): Promise<Page<GlossaryItem>> {
    const { entries } = await this.repository.snapshot();
    const overridden = new Set(entries.flatMap(({ builtInKey }) => (builtInKey ? [builtInKey] : [])));
    const builtIns = [...builtInEntries].flatMap(([key, entry]) => (overridden.has(key) ? [] : [builtInItem(key, entry)]));
    const needle = search ? fold(search) : '';
    const items = [...entries.map(itemOf), ...builtIns]
      .filter((item) => !origin || item.origin === origin)
      .filter((item) => !needle || allTerms(item).some((term) => fold(term).includes(needle)))
      .sort((a, b) => sortKey(a).localeCompare(sortKey(b)) || (a.id ?? '').localeCompare(b.id ?? ''));
    const start = (page - 1) * pageSize;
    return { items: items.slice(start, start + pageSize), page, pageSize, total: items.length };
  }

  async create(actor: Actor, input: CreateGlossaryEntryInput): Promise<GlossaryItem> {
    const builtInKey = input.builtInKey ?? null;
    if (builtInKey !== null && !builtInEntries.has(builtInKey)) {
      throw unprocessableField({ code: 'UNKNOWN_BUILT_IN', field: 'builtInKey', message: unknownBuiltIn });
    }
    const terms = input.terms ?? null;
    const created = await this.write(async (tx) => {
      if ((await this.repository.count(tx)) >= MAX_GLOSSARY_ENTRIES) {
        throw unprocessable(GLOSSARY_LIMIT_CODE, glossaryLimit);
      }
      const row = await this.repository.insert(tx, { builtInKey, active: input.active, actorId: actor.actorId });
      await this.repository.replaceTerms(tx, row.id, terms);
      const entry = { ...row, terms };
      await recordAudit(tx, {
        ...actor,
        action: 'translation_glossary.created',
        entityType,
        entityId: row.id,
        metadata: { ...auditTerm(entry), active: row.active },
      });
      return entry;
    });
    return itemOf(created);
  }

  async update(actor: Actor, id: string, input: UpdateGlossaryEntryInput): Promise<GlossaryItem> {
    const updated = await this.write(async (tx) => {
      const current = await this.repository.lock(tx, id);
      if (!current) throw notFound(entryNotFound);
      const active = input.active ?? current.active;
      const disablesBuiltIn = current.builtInKey !== null && !active;
      if (disablesBuiltIn && input.terms) {
        throw invalidData({ terms: input.active === undefined ? reactivateWithTerms : termsNotAllowed });
      }
      const terms = disablesBuiltIn ? null : (input.terms ?? current.terms);
      if (!disablesBuiltIn && !toGlossaryEntry(terms)) throw invalidData({ terms: termsRequired });
      const row = await this.repository.touch(tx, id, { active, actorId: actor.actorId });
      if (terms !== current.terms) await this.repository.replaceTerms(tx, id, terms);
      const entry = { ...row, terms };
      await recordAudit(tx, {
        ...actor,
        action: 'translation_glossary.updated',
        entityType,
        entityId: id,
        metadata: { ...auditTerm(entry), active, fields: Object.keys(input) },
      });
      return entry;
    });
    return itemOf(updated);
  }

  async remove(actor: Actor, id: string): Promise<void> {
    await this.write(async (tx) => {
      const current = await this.repository.lock(tx, id);
      if (!current) throw notFound(entryNotFound);
      await this.repository.remove(tx, id);
      await recordAudit(tx, {
        ...actor,
        action: 'translation_glossary.deleted',
        entityType,
        entityId: id,
        metadata: auditTerm(current),
      });
    });
  }

  private async write<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    const result = await withConstraintConflicts(
      () =>
        this.repository.transaction(async (tx) => {
          await this.repository.lockWrites(tx);
          return work(tx);
        }),
      uniqueConflicts,
    );
    await this.store.reload();
    return result;
  }
}
