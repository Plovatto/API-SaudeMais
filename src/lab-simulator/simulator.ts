import { parseArgs } from 'node:util';
import type { Logger } from 'pino';
import { z } from 'zod';
import type { Clock } from '../lib/clock.js';
import { parseConfig } from '../lib/simulator-config.js';
import { civilDate, CLINIC_TIME_ZONE, DAY, wallClockIn } from '../lib/time.js';
import { civilDay } from '../modules/doctors/doctors.model.js';
import { isDeliveryFailure } from '../lib/integration-client.js';
import type { ResultInput, Worklist } from '../modules/lab-integration/lab-integration.model.js';
import type { LabClient } from './client.js';
import { imageOf } from './images.js';
import { simulationOf } from './models.js';
import { seededRandom } from './random.js';

const configSchema = z.object({
  LAB_API_URL: z.url({ protocol: /^https?$/, error: 'Set the API base URL, like https://api.example.com' }),
  LAB_API_KEY: z.string({ error: 'Set the key created in Admin > Integrações' }).startsWith('slab_', {
    error: 'Use the key created in Admin > Integrações, which starts with slab_',
  }),
  date: civilDay.optional(),
  backfill: z.boolean().default(false),
  amendChance: z.coerce.number({ error: 'Use a number from 0 to 1' }).min(0).max(1).default(0),
});

export interface SimulatorConfig {
  apiUrl: string;
  apiKey: string;
  dates: string[];
  amendChance: number;
  backfill: boolean;
}

export function parseSimulatorConfig(
  args: string[],
  env: Record<string, string | undefined>,
  now: Date,
): SimulatorConfig {
  const { values } = parseArgs({
    args,
    options: { date: { type: 'string' }, 'amend-chance': { type: 'string' }, backfill: { type: 'boolean' } },
    strict: true,
  });
  const { LAB_API_URL, LAB_API_KEY, date, amendChance, backfill } = parseConfig(
    configSchema,
    {
      LAB_API_URL: env.LAB_API_URL || undefined,
      LAB_API_KEY: env.LAB_API_KEY || undefined,
      date: values.date,
      amendChance: values['amend-chance'],
      backfill: values.backfill,
    },
    'lab simulator',
  );
  return {
    apiUrl: LAB_API_URL,
    apiKey: LAB_API_KEY,
    dates: date ? [date] : [civilDate(wallClockIn(CLINIC_TIME_ZONE, now) - DAY), civilDate(wallClockIn(CLINIC_TIME_ZONE, now))],
    amendChance,
    backfill,
  };
}

interface SimulatorDeps {
  client: Pick<LabClient, 'worklist' | 'publish'> & Partial<Pick<LabClient, 'uploadImage'>>;
  clock: Clock;
  logger: Logger;
}

async function uploadImages(
  { examCode, examTypeCode, kind }: Worklist[number],
  client: SimulatorDeps['client'],
  logger: Logger,
): Promise<ResultInput['images'] | 'unavailable'> {
  if (kind !== 'imaging' || !client.uploadImage) return undefined;
  const random = seededRandom(`${examCode}:images`);
  const uploaded: NonNullable<ResultInput['images']> = [];
  for (let remaining = 1 + Math.floor(random() * 2); remaining > 0; remaining -= 1) {
    const image = imageOf(examTypeCode, random);
    if (!image) return undefined;
    const outcome = await client.uploadImage(examCode, image);
    if (isDeliveryFailure(outcome)) {
      logger.warn({ examCode, ...outcome }, 'Lab image was not uploaded; publishing without images');
      return outcome.code === 'IMAGES_UNAVAILABLE' ? 'unavailable' : uploaded.length > 0 ? uploaded : undefined;
    }
    uploaded.push(outcome);
  }
  return uploaded;
}

export async function simulate(
  { dates, amendChance, backfill }: SimulatorConfig,
  { client, clock, logger }: SimulatorDeps,
) {
  const tally = { created: 0, unchanged: 0, amended: 0, pending: 0, failed: 0 };
  let exams = 0;
  let imagesAvailable = true;
  for (const date of dates) {
    const worklist = await client.worklist(date);
    exams += worklist.length;
    for (const entry of worklist) {
      const simulation = simulationOf(entry, clock.now(), amendChance, backfill);
      if (!simulation) {
        tally.pending += 1;
        continue;
      }
      const images = imagesAvailable ? await uploadImages(entry, client, logger) : undefined;
      if (images === 'unavailable') imagesAvailable = false;
      const attached = Array.isArray(images) ? { images } : {};
      for (const result of [simulation.result, simulation.amendment]) {
        if (!result) continue;
        const outcome = await client.publish({ ...result, ...attached });
        if (typeof outcome === 'string') {
          tally[outcome] += 1;
          continue;
        }
        logger.warn({ examCode: result.examCode, ...outcome }, 'Lab result was not published');
        tally.failed += 1;
        break;
      }
    }
  }
  logger.info({ dates, exams, ...tally }, 'Lab simulation finished');
  return tally;
}
