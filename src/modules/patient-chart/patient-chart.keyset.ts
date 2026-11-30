import { desc, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import type { Transaction } from '../../database/pg-client.js';
import type { Locale } from '../../lib/locale.js';
import type { FreeText } from '../content-translations/content-translations.free-text.js';

export interface ChartCursor {
  at: string;
  key: string;
}

export interface ChartScope {
  tx: Transaction;
  patientId: string;
  doctorId: string;
  now: Date;
  locale: Locale;
  after: ChartCursor | undefined;
  mayReadRecords: boolean;
  limit: number;
}

export interface ChartRow<E> {
  entry: E;
  cursor: ChartCursor;
  texts?: { sources: FreeText[]; apply: (texts: readonly (string | null)[]) => E };
}

const AT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const KEY_PATTERN = /^[0-9a-z.-]{1,80}$/;

export function encodeCursor({ at, key }: ChartCursor): string {
  return Buffer.from(JSON.stringify([at, key])).toString('base64url');
}

export function decodeCursor(value: string): ChartCursor | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed) || parsed.length !== 2) return undefined;
  const [at, key] = parsed as unknown[];
  if (typeof at !== 'string' || !AT_PATTERN.test(at) || Number.isNaN(Date.parse(at))) return undefined;
  if (typeof key !== 'string' || !KEY_PATTERN.test(key)) return undefined;
  return { at, key };
}

const atKeyOf = (at: AnyPgColumn) =>
  sql<string>`to_char(${at} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

export const idKey = (column: AnyPgColumn, prefix = '') => sql`(${prefix} || ${column}::text) collate "C"`;

export function ordered(at: AnyPgColumn, key: SQL, cursor: ChartCursor | undefined) {
  return {
    sortColumns: { atKey: atKeyOf(at), key: sql<string>`${key}` },
    after: cursor && sql`(${at}, ${key}) < (${cursor.at}::timestamptz, ${cursor.key} collate "C")`,
    orderBy: [desc(at), sql`${key} desc`] as const,
  };
}

export const cursorOf = (row: { atKey: string; key: string }): ChartCursor => ({ at: row.atKey, key: row.key });

function compare(a: ChartCursor, b: ChartCursor): number {
  if (a.at !== b.at) return a.at < b.at ? 1 : -1;
  return a.key < b.key ? 1 : a.key > b.key ? -1 : 0;
}

export function pageOf<R extends { cursor: ChartCursor }>(found: readonly R[], limit: number) {
  const merged = [...found].sort((a, b) => compare(a.cursor, b.cursor));
  const rows = merged.slice(0, limit);
  const last = rows.at(-1);
  return { rows, nextCursor: merged.length > limit && last ? encodeCursor(last.cursor) : null };
}

export interface TextPart<E> {
  sources: FreeText[];
  put: (entry: E, texts: readonly (string | null)[]) => E;
}

export function withTexts<E>(entry: E, parts: readonly TextPart<E>[]): ChartRow<E>['texts'] {
  const sources = parts.flatMap((part) => part.sources);
  if (sources.length === 0) return undefined;
  return {
    sources,
    apply: (texts) => {
      let offset = 0;
      return parts.reduce((current, part) => {
        const slice = texts.slice(offset, offset + part.sources.length);
        offset += part.sources.length;
        return part.put(current, slice);
      }, entry);
    },
  };
}
