import type { ObjectStorage, StoredObject } from '@/lib/object-storage.js';

export interface FakeObjectStorage extends ObjectStorage {
  objects: Map<string, StoredObject>;
}

export function createFakeObjectStorage(): FakeObjectStorage {
  const objects = new Map<string, StoredObject>();
  return {
    objects,
    presignUpload: (key, contentType, ttlSeconds) =>
      Promise.resolve(`https://storage.saudemais.test/${key}?upload=${contentType}&ttl=${ttlSeconds}`),
    presignDownload: (key, ttlSeconds) =>
      Promise.resolve(`https://storage.saudemais.test/${key}?download=1&ttl=${ttlSeconds}`),
    inspect: (key) => Promise.resolve(objects.get(key) ?? null),
  };
}
