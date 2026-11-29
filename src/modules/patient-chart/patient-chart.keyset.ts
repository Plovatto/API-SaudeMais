import { desc, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import type { Transaction } from '../../database/pg-client.js';
import type { Locale } from '../../lib/locale.js';
import type { FreeText } from '../content-translations/content-translations.free-text.js';
import { timelineTypes, type EntryOf, type TimelineEntry, type TimelineType } from './patient-chart.model.js';

export interface TimelineCursor {
  at: string;
  type: TimelineType;
  key: string;
}

export interface TimelineScope {
  tx: Transaction;
  patientId: string;
  doctorId: string;
  now: Date;
  locale: Locale;
  after: TimelineCursor | undefined;
  mayReadRecords: boolean;
  limit: number;
}

export interface TimelineRow<E extends TimelineEntry = TimelineEntry> {
  entry: E;
  cursor: TimelineCursor;
  texts?: { sources: FreeText[]; apply: (texts: readonly (string | null)[]) => E };
}

export interface TimelineProvider<T extends TimelineType = TimelineType> {
  type: T;
  read(scope: TimelineScope): Promise<TimelineRow<EntryOf<T>>[]>;
}

export type AnyProvider = { [T in TimelineType]: TimelineProvider<T> }[TimelineType];

const AT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const KEY_PATTERN = /^[0-9a-z.-]{1,80}$/;

export const rankOf = (type: TimelineType) => timelineTypes.indexOf(type);

const isType = (value: unknown): value is TimelineType => timelineTypes.some((type) => type === value);

export function encodeCursor({ at, type, key }: TimelineCursor): string {
  return Buffer.from(JSON.stringify([at, type, key])).toString('base64url');
}

export function decodeCursor(value: string): TimelineCursor | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed) || parsed.length !== 3) return undefined;
  const [at, type, key] = parsed as unknown[];
  if (typeof at !== 'string' || !AT_PATTERN.test(at) || Number.isNaN(Date.parse(at))) return undefined;
  if (!isType(type) || typeof key !== 'string' || !KEY_PATTERN.test(key)) return undefined;
  return { at, type, key };
}

const atKeyOf = (at: AnyPgColumn) =>
  sql<string>`to_char(${at} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

function afterCursor(type: TimelineType, at: AnyPgColumn, key: SQL, cursor: TimelineCursor | undefined) {
  if (!cursor) return undefined;
  const cursorAt = sql`${cursor.at}::timestamptz`;
  const rank = rankOf(type);
  const cursorRank = rankOf(cursor.type);
  if (rank > cursorRank) return sql`${at} <= ${cursorAt}`;
  if (rank < cursorRank) return sql`${at} < ${cursorAt}`;
  return sql`(${at}, ${key}) < (${cursorAt}, ${cursor.key} collate "C")`;
}

export function ordered(type: TimelineType, at: AnyPgColumn, key: SQL, cursor: TimelineCursor | undefined) {
  return {
    sortColumns: { atKey: atKeyOf(at), key: sql<string>`${key}` },
    after: afterCursor(type, at, key, cursor),
    orderBy: [desc(at), sql`${key} desc`] as const,
  };
}

export const idKey = (column: AnyPgColumn) => sql`${column}::text collate "C"`;

export const cursorOf = (type: TimelineType, row: { atKey: string; key: string }): TimelineCursor => ({
  at: row.atKey,
  type,
  key: row.key,
});

export function compare(a: TimelineCursor, b: TimelineCursor): number {
  if (a.at !== b.at) return a.at < b.at ? 1 : -1;
  const rank = rankOf(a.type) - rankOf(b.type);
  if (rank !== 0) return rank;
  return a.key < b.key ? 1 : a.key > b.key ? -1 : 0;
}
