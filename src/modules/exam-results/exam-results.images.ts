import type { ResultPayloadImage } from '../../database/schema/exam-results.js';
import { inspectImage } from '../../lib/image-validation.js';
import { readLimited } from '../../lib/limited-read.js';
import type { ObjectStorage } from '../../lib/object-storage.js';
import type { ResultImageView } from './exam-results.model.js';

const VIEW_TTL_SECONDS = 300;
const DOWNLOAD_TIMEOUT_MS = 10_000;

export interface DownloadedImage {
  data: Buffer;
  description: string;
}

export type ImageSigner = (images: readonly ResultPayloadImage[]) => Promise<ResultImageView[]>;

export function createImageSigner(storage: ObjectStorage | undefined): ImageSigner {
  return async (images) => {
    if (!storage) return [];
    return Promise.all(
      images.map(async ({ objectKey, contentType, sizeBytes, description }) => ({
        url: await storage.presignDownload(objectKey, VIEW_TTL_SECONDS),
        contentType,
        sizeBytes,
        description,
      })),
    );
  };
}

export async function downloadImages(images: readonly ResultImageView[]): Promise<DownloadedImage[]> {
  const settled = await Promise.allSettled(
    images.map(async ({ url, description, contentType, sizeBytes }) => {
      const response = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
      if (!response.ok || !response.body) throw new Error(`Image download failed with status ${response.status}`);
      const declared = response.headers.get('content-length');
      const data = await readLimited(response.body, sizeBytes, declared === null ? null : Number(declared));
      if (data.length !== sizeBytes || !(await inspectImage(data, contentType))) {
        throw new Error('Stored image does not match what was published');
      }
      return { data, description };
    }),
  );
  return settled.flatMap((outcome) => (outcome.status === 'fulfilled' ? [outcome.value] : []));
}
