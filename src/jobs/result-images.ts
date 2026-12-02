import { randomUUID } from 'node:crypto';
import { and, asc, eq, notExists, sql } from 'drizzle-orm';
import type pg from 'pg';
import type { Database } from '../database/pg-client.js';
import { bookings } from '../database/schema/bookings.js';
import { examTypes } from '../database/schema/catalog.js';
import { examResultImages, examResults, examResultVersions } from '../database/schema/exam-results.js';
import type { InferInsertModel } from 'drizzle-orm';
import { runWithSessionLock } from '../database/session-lock.js';
import { imagesOf } from '../lab-simulator/images.js';
import { uploadObject, type ObjectStorage } from '../lib/object-storage.js';

const BACKFILL_LOCK = 727_006;
const BATCH = 50;
const CONTENT_TYPE = 'image/png' as const;

export interface ResultImagesReport {
  attached: number;
}

type Put = (key: string, contentType: string, body: Uint8Array) => Promise<void>;

export function createResultImagesBackfill(db: Database, storage: ObjectStorage | undefined, put?: Put) {
  const send: Put | undefined = put ?? (storage && ((key, type, body) => uploadObject(storage, key, type, body)));

  const pending = () =>
    db
      .select({
        resultId: examResultVersions.resultId,
        version: examResultVersions.version,
        examCode: sql<string>`${bookings.publicCode}`,
        examTypeCode: examTypes.code,
      })
      .from(examResultVersions)
      .innerJoin(examResults, eq(examResults.id, examResultVersions.resultId))
      .innerJoin(bookings, eq(bookings.id, examResults.bookingId))
      .innerJoin(examTypes, eq(examTypes.id, bookings.examTypeId))
      .where(
        and(
          eq(examTypes.kind, 'imaging'),
          sql`${examResultVersions.version} = (select max(v.version) from exam_result_versions v where v.result_id = ${examResultVersions.resultId})`,
          sql`not (${examResultVersions.payload} ? 'images')`,
          notExists(
            db
              .select({ one: sql`1` })
              .from(examResultImages)
              .where(
                and(
                  eq(examResultImages.resultId, examResultVersions.resultId),
                  eq(examResultImages.version, examResultVersions.version),
                ),
              ),
          ),
        ),
      )
      .orderBy(asc(examResultVersions.resultId))
      .limit(BATCH);

  const run = async (): Promise<ResultImagesReport> => {
    if (!send) throw new Error('Image storage is not configured; set the OBJECT_STORAGE_* variables');
    let attached = 0;
    for (let batch = await pending(); batch.length > 0; batch = await pending()) {
      for (const { resultId, version, examCode, examTypeCode } of batch) {
        const rows: InferInsertModel<typeof examResultImages>[] = [];
        for (const [position, image] of imagesOf(examCode, examTypeCode).entries()) {
          const objectKey = `exam-results/${examCode}/${randomUUID()}.png`;
          await send(objectKey, CONTENT_TYPE, image.png);
          rows.push({
            resultId,
            version,
            position,
            objectKey,
            contentType: CONTENT_TYPE,
            sizeBytes: image.png.length,
            sha256: image.sha256,
            description: image.description,
          });
        }
        await db.insert(examResultImages).values(rows);
        attached += 1;
      }
    }
    return { attached };
  };

  const runExclusive = (pool: pg.Pool): Promise<ResultImagesReport | undefined> =>
    runWithSessionLock(pool, BACKFILL_LOCK, 'Result images backfill', run);

  return { run, runExclusive };
}
