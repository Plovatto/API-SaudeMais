import { Readable } from 'node:stream';
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client, S3ServiceException } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { readLimited } from './limited-read.js';

export interface StoredObject {
  sizeBytes: number;
  contentType: string;
}

export interface ObjectStorage {
  presignUpload(key: string, contentType: string, sizeBytes: number, ttlSeconds: number): Promise<string>;
  presignDownload(key: string, ttlSeconds: number): Promise<string>;
  inspect(key: string): Promise<StoredObject | null>;
  read(key: string, maxBytes: number): Promise<Buffer | null>;
}

export interface ObjectStorageConfig {
  endpoint?: string | undefined;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

const UPLOAD_TTL_SECONDS = 600;
const UPLOAD_TIMEOUT = 15_000;

export async function uploadObject(
  storage: ObjectStorage,
  key: string,
  contentType: string,
  body: Uint8Array,
): Promise<void> {
  const url = await storage.presignUpload(key, contentType, body.length, UPLOAD_TTL_SECONDS);
  const response = await fetch(url, {
    method: 'PUT',
    body,
    headers: { 'Content-Type': contentType },
    signal: AbortSignal.timeout(UPLOAD_TIMEOUT),
  });
  if (!response.ok) throw new Error(`Object upload failed with status ${response.status}`);
}

export function createS3ObjectStorage({
  endpoint,
  region,
  bucket,
  accessKeyId,
  secretAccessKey,
}: ObjectStorageConfig): ObjectStorage {
  const client = new S3Client({
    region,
    credentials: { accessKeyId, secretAccessKey },
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    ...(endpoint && { endpoint, forcePathStyle: true }),
  });
  return {
    presignUpload: (key, contentType, sizeBytes, ttlSeconds) =>
      getSignedUrl(
        client,
        new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: contentType, ContentLength: sizeBytes }),
        { expiresIn: ttlSeconds, signableHeaders: new Set(['content-type', 'content-length']) },
      ),
    presignDownload: (key, ttlSeconds) =>
      getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: ttlSeconds }),
    async inspect(key) {
      try {
        const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return { sizeBytes: head.ContentLength ?? 0, contentType: head.ContentType ?? '' };
      } catch (err) {
        if (err instanceof S3ServiceException && err.$metadata.httpStatusCode === 404) return null;
        throw err;
      }
    },
    async read(key, maxBytes) {
      try {
        const { Body, ContentLength } = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        if (!(Body instanceof Readable)) return null;
        return await readLimited(Body, maxBytes, ContentLength);
      } catch (err) {
        if (err instanceof S3ServiceException && err.$metadata.httpStatusCode === 404) return null;
        throw err;
      }
    },
  };
}
