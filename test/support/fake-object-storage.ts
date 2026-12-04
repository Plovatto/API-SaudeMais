import type { ObjectStorage, StoredObject } from '@/lib/object-storage.js';
import { BodyTooLargeError } from '@/lib/limited-read.js';

export interface FakeObjectStorage extends ObjectStorage {
  objects: Map<string, StoredObject>;
  bodies: Map<string, Buffer>;
  signedSizes: Map<string, number>;
  put(key: string, contentType: string, data: Buffer): void;
}

export function createFakeObjectStorage(): FakeObjectStorage {
  const objects = new Map<string, StoredObject>();
  const bodies = new Map<string, Buffer>();
  const signedSizes = new Map<string, number>();
  return {
    objects,
    bodies,
    signedSizes,
    put(key, contentType, data) {
      objects.set(key, { sizeBytes: data.length, contentType });
      bodies.set(key, data);
    },
    presignUpload(key, contentType, sizeBytes, ttlSeconds) {
      signedSizes.set(key, sizeBytes);
      return Promise.resolve(
        `https://storage.saudemais.test/${key}?upload=${contentType}&length=${sizeBytes}&ttl=${ttlSeconds}`,
      );
    },
    presignDownload: (key, ttlSeconds) =>
      Promise.resolve(`https://storage.saudemais.test/${key}?download=1&ttl=${ttlSeconds}`),
    inspect: (key) => Promise.resolve(objects.get(key) ?? null),
    read(key, maxBytes) {
      const data = bodies.get(key);
      if (data && data.length > maxBytes) return Promise.reject(new BodyTooLargeError(maxBytes));
      return Promise.resolve(data ?? null);
    },
  };
}
