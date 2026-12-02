import type { ResultPayloadImage } from '../../database/schema/exam-results.js';
import type { ObjectStorage } from '../../lib/object-storage.js';
import type { ResultImageView } from './exam-results.model.js';

const VIEW_TTL_SECONDS = 300;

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
