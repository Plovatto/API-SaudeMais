import { sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import '../docs/zod-extend.js';
import { z } from 'zod';
import { localized } from './messages.js';

export const searchText = z
  .string()
  .trim()
  .max(120, localized({ pt: 'A busca pode ter até 120 caracteres.', en: 'The search can have up to 120 characters.' }))
  .optional()
  .openapi({ example: 'maria' });

const escapeLike = (search: string) => search.replace(/[\\%_]/g, '\\$&');

export function likePattern(search: string): string {
  return `%${escapeLike(search)}%`;
}

export function prefixPattern(search: string): string {
  return `${escapeLike(search)}%`;
}

export function unaccentMatch(column: AnyPgColumn | SQL, search: string): SQL {
  return sql`unaccent(${column}) ilike unaccent(${likePattern(search)})`;
}
