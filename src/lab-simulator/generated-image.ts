import { createHash } from 'node:crypto';
import type { ResultPayloadImage } from '../database/schema/exam-results.js';

export interface GeneratedImage {
  data: Buffer;
  contentType: ResultPayloadImage['contentType'];
  extension: 'png' | 'jpg';
  sha256: string;
  description: string;
}

export function generatedImage(
  data: Buffer,
  contentType: GeneratedImage['contentType'],
  description: string,
): GeneratedImage {
  return {
    data,
    contentType,
    extension: contentType === 'image/png' ? 'png' : 'jpg',
    sha256: createHash('sha256').update(data).digest('hex'),
    description,
  };
}
