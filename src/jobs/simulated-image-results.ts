import { sql } from 'drizzle-orm';
import type pg from 'pg';
import type { Database } from '../database/pg-client.js';
import { runWithSessionLock } from '../database/session-lock.js';

const RESET_LOCK = 727_007;
const EXAMPLES = 10;
const DRAWN_BY_CODE = '%gerada por código%';

type Match = { id: string; code: string };
type Count = { total: number };

export interface SimulatedImageResultsReport {
  applied: boolean;
  matched: number;
  deleted: number;
  detachedImages: number;
  examples: string[];
}

const matching = sql`
  select er.id, b.public_code as code
  from exam_results er
  join bookings b on b.id = er.booking_id
  join exam_types t on t.id = b.exam_type_id
  where t.kind = 'imaging'
    and er.external_id like 'SIM-%'
    and (
      exists (
        select 1
        from exam_result_versions v,
          jsonb_array_elements(coalesce(v.payload -> 'images', '[]'::jsonb)) image
        where v.result_id = er.id and image ->> 'description' like ${DRAWN_BY_CODE}
      )
      or exists (
        select 1 from exam_result_images ri where ri.result_id = er.id and ri.description like ${DRAWN_BY_CODE}
      )
    )
`;

export function createSimulatedImageResultsReset(db: Database) {
  const run = (apply: boolean): Promise<SimulatedImageResultsReport> =>
    db.transaction(async (tx) => {
      const { rows } = (await tx.execute<Match>(matching)) as { rows: Match[] };
      const examples = rows.slice(0, EXAMPLES).map(({ code }) => code);
      if (!apply) {
        const { rows: attached } = (await tx.execute<Count>(sql`
          select count(*)::int as total from exam_result_images where description like ${DRAWN_BY_CODE}
            and result_id not in (select id from (${matching}) simulated)
        `)) as { rows: Count[] };
        return {
          applied: false,
          matched: rows.length,
          deleted: 0,
          detachedImages: attached[0]?.total ?? 0,
          examples,
        };
      }
      let deleted = 0;
      if (rows.length > 0) {
        const ids = sql.join(
          rows.map(({ id }) => sql`${id}::uuid`),
          sql`, `,
        );
        const result = (await tx.execute(sql`delete from exam_results where id in (${ids})`)) as {
          rowCount: number | null;
        };
        deleted = result.rowCount ?? 0;
      }
      const detached = (await tx.execute(
        sql`delete from exam_result_images where description like ${DRAWN_BY_CODE}`,
      )) as { rowCount: number | null };
      return {
        applied: true,
        matched: rows.length,
        deleted,
        detachedImages: detached.rowCount ?? 0,
        examples,
      };
    });

  const runExclusive = (pool: pg.Pool, apply: boolean) =>
    runWithSessionLock(pool, RESET_LOCK, 'Simulated image results reset', () => run(apply));

  return { run, runExclusive };
}
