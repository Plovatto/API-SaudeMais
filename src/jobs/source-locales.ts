import { and, asc, gt, inArray, isNotNull, isNull, sql, type SQL } from 'drizzle-orm';
import type pg from 'pg';
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core';
import { logger } from '../config/logger.js';
import type { Database } from '../database/pg-client.js';
import { bookings } from '../database/schema/bookings.js';
import { doctorTimeOff } from '../database/schema/doctor-schedule.js';
import { users } from '../database/schema/users.js';
import { recipientLocale, type Locale } from '../lib/locale.js';
import { detectSourceLocale } from '../modules/content-translations/content-translations.free-text.js';

const BACKFILL_LOCK = 727_005;
const BATCH = 500;

interface Target {
  table: PgTable;
  id: AnyPgColumn;
  text: AnyPgColumn;
  locale: AnyPgColumn;
  localeKey: string;
  author: SQL<Locale | null>;
}

const userLocale = (userId: AnyPgColumn) => sql<Locale | null>`(select ${users.locale} from ${users} where ${users.id} = ${userId})`;

const targets = {
  bookingNotes: {
    table: bookings,
    id: bookings.id,
    text: bookings.notes,
    locale: bookings.notesSourceLocale,
    localeKey: 'notesSourceLocale',
    author: userLocale(bookings.patientId),
  },
  cancelReasons: {
    table: bookings,
    id: bookings.id,
    text: bookings.cancelReason,
    locale: bookings.cancelReasonSourceLocale,
    localeKey: 'cancelReasonSourceLocale',
    author: sql<Locale | null>`coalesce((select canceller.locale from ${users} as canceller where canceller.id = ${bookings.cancelledBy}), ${userLocale(bookings.patientId)})`,
  },
  timeOffReasons: {
    table: doctorTimeOff,
    id: doctorTimeOff.id,
    text: doctorTimeOff.reason,
    locale: doctorTimeOff.sourceLocale,
    localeKey: 'sourceLocale',
    author: userLocale(doctorTimeOff.doctorId),
  },
} satisfies Record<string, Target>;

export type SourceLocaleReport = Record<keyof typeof targets, number>;

async function fillBatch(db: Database, target: Target, after: string | null): Promise<{ last: string | null; filled: number }> {
  const rows = await db
    .select({ id: sql<string>`${target.id}`, text: sql<string>`${target.text}`, author: target.author })
    .from(target.table)
    .where(
      and(
        isNotNull(target.text),
        isNull(target.locale),
        sql`btrim(${target.text}) <> ''`,
        after === null ? undefined : gt(target.id, after),
      ),
    )
    .orderBy(asc(target.id))
    .limit(BATCH);
  const last = rows.at(-1)?.id ?? null;
  if (last === null) return { last, filled: 0 };
  const detected: { id: string; text: string; locale: Locale }[] = [];
  for (const { id, text, author } of rows) {
    const locale = await detectSourceLocale(text, recipientLocale(author));
    if (locale) detected.push({ id, text, locale });
  }
  if (detected.length === 0) return { last, filled: 0 };
  const byId = (value: (row: (typeof detected)[number]) => string) =>
    sql`case ${target.id} ${sql.join(
      detected.map((row) => sql`when ${row.id}::uuid then ${value(row)}`),
      sql` `,
    )} end`;
  const updated = await db
    .update(target.table)
    .set({ [target.localeKey]: byId((row) => row.locale) })
    .where(
      and(
        inArray(
          target.id,
          detected.map((row) => row.id),
        ),
        isNull(target.locale),
        sql`${target.text} = ${byId((row) => row.text)}`,
      ),
    )
    .returning({ id: target.id });
  return { last, filled: updated.length };
}

async function fill(db: Database, target: Target): Promise<number> {
  let filled = 0;
  let after: string | null = null;
  for (;;) {
    const batch = await fillBatch(db, target, after);
    filled += batch.filled;
    if (batch.last === null) return filled;
    after = batch.last;
  }
}

interface LockRow {
  acquired: boolean;
}

export function createSourceLocaleBackfill(db: Database) {
  const run = async (): Promise<SourceLocaleReport> => ({
    bookingNotes: await fill(db, targets.bookingNotes),
    cancelReasons: await fill(db, targets.cancelReasons),
    timeOffReasons: await fill(db, targets.timeOffReasons),
  });

  const runExclusive = async (pool: pg.Pool): Promise<SourceLocaleReport | undefined> => {
    const client = await pool.connect();
    try {
      const { rows } = await client.query<LockRow>('select pg_try_advisory_lock($1, 0) as acquired', [BACKFILL_LOCK]);
      if (!rows[0]?.acquired) {
        logger.warn('Source locale backfill skipped: another run is in progress');
        return undefined;
      }
      try {
        const report = await run();
        logger.info({ report }, 'Source locale backfill finished');
        return report;
      } finally {
        await client.query('select pg_advisory_unlock($1, 0)', [BACKFILL_LOCK]);
      }
    } finally {
      client.release();
    }
  };

  return { run, runExclusive };
}
