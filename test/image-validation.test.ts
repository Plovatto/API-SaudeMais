import { describe, expect, it } from 'vitest';
import { inspectImage } from '@/lib/image-validation.js';
import { BodyTooLargeError, readLimited } from '@/lib/limited-read.js';
import { craftedPng, malformedRgbaPng, pngChunk, sampleJpeg, samplePng } from './support/sample-image.js';

const png = (data: Buffer) => inspectImage(data, 'image/png');
const jpeg = (data: Buffer) => inspectImage(data, 'image/jpeg');

function jpegOf(width: number, height: number, precision = 8) {
  const dimensions = Buffer.alloc(4);
  dimensions.writeUInt16BE(height, 0);
  dimensions.writeUInt16BE(width, 2);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, precision]),
    dimensions,
    Buffer.from([0x01, 0x01, 0x11, 0x00]),
    Buffer.from([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x12, 0x34]),
    Buffer.from([0xff, 0xd9]),
  ]);
}

async function* chunksOf(...parts: Uint8Array[]) {
  for (const part of parts) yield await Promise.resolve(part);
}

describe('png validation', () => {
  it('accepts the PNGs the lab simulator draws and small hand-built ones', async () => {
    expect(await png(samplePng().data)).toEqual({ width: 256, height: 256 });
    expect(await png(craftedPng())).toEqual({ width: 4, height: 4 });
    expect(await png(craftedPng({ width: 1, height: 1, interlace: 1, pixels: Buffer.alloc(5) }))).toEqual({
      width: 1,
      height: 1,
    });
    expect(await png(craftedPng({ width: 2, height: 2, interlace: 1, pixels: Buffer.alloc(19) }))).toEqual({
      width: 2,
      height: 2,
    });
    const indexed = craftedPng({
      colorType: 3,
      width: 2,
      height: 2,
      pixels: Buffer.alloc(6),
      extra: [pngChunk('PLTE', Buffer.alloc(6))],
    });
    expect(await png(indexed)).toEqual({ width: 2, height: 2 });
  });

  it('refuses the corrupt RGBA PNG that used to bring the process down', async () => {
    expect(await png(malformedRgbaPng())).toBeNull();
  });

  it('refuses invalid compressed data, bad filters, short or oversized pixel data and unknown formats', async () => {
    const badFilter = Buffer.alloc(4 * 17);
    badFilter[17] = 9;
    expect(await png(craftedPng({ pixels: badFilter }))).toBeNull();
    expect(await png(craftedPng({ pixels: Buffer.alloc(10) }))).toBeNull();
    expect(await png(craftedPng({ width: 2, height: 2, pixels: Buffer.alloc(10_000_000) }))).toBeNull();
    expect(await png(craftedPng({ interlace: 1, compressed: Buffer.from([0x78, 0x9c, 0xff]) }))).toBeNull();
    expect(await png(Buffer.from('GIF89a plus some padding bytes to pass the size check....'))).toBeNull();
    expect(await png(Buffer.alloc(0))).toBeNull();
  });

  it('refuses dimensions past the limits without decoding anything', async () => {
    const pixels = Buffer.alloc(8);
    expect(await png(craftedPng({ width: 9000, height: 1, pixels }))).toBeNull();
    expect(await png(craftedPng({ width: 1, height: 9000, pixels }))).toBeNull();
    expect(await png(craftedPng({ width: 5000, height: 5000, pixels }))).toBeNull();
    expect(await png(craftedPng({ width: 0, height: 4, pixels }))).toBeNull();
    expect(await png(craftedPng({ depth: 7, pixels }))).toBeNull();
    expect(await png(craftedPng({ colorType: 5, pixels }))).toBeNull();
    expect(await png(craftedPng({ interlace: 2, pixels }))).toBeNull();
  });

  it('refuses broken structure: checksum, missing palette, trailing bytes and unknown critical chunks', async () => {
    const tampered = craftedPng();
    tampered[20] = (tampered[20] ?? 0) ^ 0xff;
    expect(await png(tampered)).toBeNull();
    expect(await png(craftedPng({ colorType: 3, pixels: Buffer.alloc(20) }))).toBeNull();
    expect(await png(Buffer.concat([craftedPng(), Buffer.from([0])]))).toBeNull();
    expect(await png(craftedPng({ extra: [pngChunk('XYZW', Buffer.alloc(2))] }))).toBeNull();
    expect(await png(craftedPng({ extra: [pngChunk('tEXt', Buffer.from('a\0b'))] }))).toEqual({ width: 4, height: 4 });
    expect(await png(craftedPng().subarray(0, 60))).toBeNull();
  });
});

describe('jpeg validation', () => {
  it('accepts the library pictures and a minimal frame', async () => {
    expect(await jpeg(sampleJpeg().data)).toEqual({ width: 768, height: 768 });
    expect(await jpeg(jpegOf(10, 20))).toEqual({ width: 10, height: 20 });
  });

  it('refuses truncated files, missing frames, odd precision and oversized pictures', async () => {
    const whole = jpegOf(10, 20);
    expect(await jpeg(whole.subarray(0, whole.length - 2))).toBeNull();
    expect(await jpeg(whole.subarray(0, 8))).toBeNull();
    expect(await jpeg(Buffer.from([0xff, 0xd8, 0xff, 0xda, 0x00, 0x08, 1, 1, 0, 0, 0x3f, 0, 0xff, 0xd9]))).toBeNull();
    expect(await jpeg(jpegOf(10, 20, 12))).toBeNull();
    expect(await jpeg(jpegOf(9000, 20))).toBeNull();
    expect(await jpeg(jpegOf(5000, 5000))).toBeNull();
    expect(await jpeg(jpegOf(0, 20))).toBeNull();
    expect(await jpeg(samplePng().data)).toBeNull();
  });
});

describe('limited reads', () => {
  it('joins the chunks that fit', async () => {
    expect((await readLimited(chunksOf(Buffer.from('ab'), Buffer.from('cd')), 4)).toString()).toBe('abcd');
  });

  it('stops at the limit and rejects a declared length that is already too long', async () => {
    await expect(readLimited(chunksOf(Buffer.from('abc'), Buffer.from('de')), 4)).rejects.toBeInstanceOf(BodyTooLargeError);
    await expect(readLimited(chunksOf(Buffer.from('a')), 4, 5)).rejects.toBeInstanceOf(BodyTooLargeError);
    expect((await readLimited(chunksOf(Buffer.from('a')), 4, 1)).toString()).toBe('a');
  });
});
