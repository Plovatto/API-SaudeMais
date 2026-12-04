import { crc32, deflateSync } from 'node:zlib';
import { imageOf, imagesOf } from '@/lab-simulator/images.js';
import { seededRandom } from '@/lab-simulator/random.js';
import { sha256Hex } from '@/lib/hash.js';

export interface SampleImage {
  data: Buffer;
  contentType: 'image/png' | 'image/jpeg';
  sizeBytes: number;
  sha256: string;
}

const sample = (data: Buffer, contentType: SampleImage['contentType']): SampleImage => ({
  data,
  contentType,
  sizeBytes: data.length,
  sha256: sha256Hex(data),
});

export const samplePng = (seed = 'sample') => sample(imageOf('raio_x', seededRandom(seed)).data, 'image/png');

export function sampleJpeg(): SampleImage {
  const [picture] = imagesOf('EX-7F3K2Q', 'densitometria');
  if (!picture) throw new Error('No sample image was generated');
  return sample(picture.data, 'image/jpeg');
}

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export function pngChunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, tail]);
}

export interface CraftedPng {
  width?: number;
  height?: number;
  depth?: number;
  colorType?: number;
  interlace?: number;
  pixels?: Buffer;
  compressed?: Buffer;
  extra?: Buffer[];
}

export function craftedPng({
  width = 4,
  height = 4,
  depth = 8,
  colorType = 6,
  interlace = 0,
  pixels,
  compressed,
  extra = [],
}: CraftedPng = {}): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([depth, colorType, 0, 0, interlace], 8);
  const rows = pixels ?? Buffer.alloc(height * (1 + Math.ceil((width * depth * 4) / 8)));
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', header),
    ...extra,
    pngChunk('IDAT', compressed ?? deflateSync(rows)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

export const malformedRgbaPng = () => craftedPng({ compressed: Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]) });
