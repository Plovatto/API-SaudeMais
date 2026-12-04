import { promisify } from 'node:util';
import { crc32, inflate } from 'node:zlib';

export type ValidatedImageType = 'image/png' | 'image/jpeg';

export interface ImageInfo {
  width: number;
  height: number;
}

export const MAX_IMAGE_DIMENSION = 8192;
export const MAX_IMAGE_PIXELS = 16_000_000;
export const MAX_DECODED_IMAGE_BYTES = 64 * 1024 * 1024;

const inflateAsync = promisify(inflate);

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CHUNK_OVERHEAD = 12;
const IHDR_LENGTH = 13;
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const DEPTHS: Record<number, readonly number[]> = {
  0: [1, 2, 4, 8, 16],
  2: [8, 16],
  3: [1, 2, 4, 8],
  4: [8, 16],
  6: [8, 16],
};
const ADAM7 = [
  { x: 0, y: 0, dx: 8, dy: 8 },
  { x: 4, y: 0, dx: 8, dy: 8 },
  { x: 0, y: 4, dx: 4, dy: 8 },
  { x: 2, y: 0, dx: 4, dy: 4 },
  { x: 0, y: 2, dx: 2, dy: 4 },
  { x: 1, y: 0, dx: 2, dy: 2 },
  { x: 0, y: 1, dx: 1, dy: 2 },
];
const LAST_FILTER = 4;
const KNOWN_CRITICAL = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND']);

interface Header extends ImageInfo {
  depth: number;
  colorType: number;
  interlaced: boolean;
}

interface Layout {
  rows: number;
  rowBytes: number;
}

const withinLimits = ({ width, height }: ImageInfo) =>
  width > 0 &&
  height > 0 &&
  width <= MAX_IMAGE_DIMENSION &&
  height <= MAX_IMAGE_DIMENSION &&
  width * height <= MAX_IMAGE_PIXELS;

function parseHeader(data: Buffer): Header | null {
  const width = data.readUInt32BE(0);
  const height = data.readUInt32BE(4);
  const depth = data.readUInt8(8);
  const colorType = data.readUInt8(9);
  const interlace = data.readUInt8(12);
  if (!DEPTHS[colorType]?.includes(depth) || data.readUInt8(10) !== 0 || data.readUInt8(11) !== 0) return null;
  if (interlace > 1 || !withinLimits({ width, height })) return null;
  return { width, height, depth, colorType, interlaced: interlace === 1 };
}

function layoutsOf({ width, height, depth, colorType, interlaced }: Header): Layout[] {
  const bitsPerPixel = (CHANNELS[colorType] ?? 1) * depth;
  const rowBytes = (columns: number) => 1 + Math.ceil((columns * bitsPerPixel) / 8);
  if (!interlaced) return [{ rows: height, rowBytes: rowBytes(width) }];
  return ADAM7.flatMap(({ x, y, dx, dy }) => {
    const columns = Math.ceil((width - x) / dx);
    const rows = Math.ceil((height - y) / dy);
    return columns > 0 && rows > 0 ? [{ rows, rowBytes: rowBytes(columns) }] : [];
  });
}

function hasValidFilters(decoded: Buffer, layouts: readonly Layout[]): boolean {
  let offset = 0;
  for (const { rows, rowBytes } of layouts) {
    for (let row = 0; row < rows; row += 1) {
      if ((decoded[offset] ?? Number.POSITIVE_INFINITY) > LAST_FILTER) return false;
      offset += rowBytes;
    }
  }
  return true;
}

async function inspectPng(data: Buffer): Promise<ImageInfo | null> {
  if (data.length < PNG_SIGNATURE.length + 3 * CHUNK_OVERHEAD + IHDR_LENGTH) return null;
  if (!data.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) return null;
  let header: Header | null = null;
  let palette = false;
  let ended = false;
  let previous = '';
  const compressed: Buffer[] = [];
  let offset = PNG_SIGNATURE.length;
  while (offset < data.length) {
    if (ended || offset + CHUNK_OVERHEAD > data.length) return null;
    const length = data.readUInt32BE(offset);
    const end = offset + 8 + length + 4;
    if (end > data.length) return null;
    const type = data.toString('latin1', offset + 4, offset + 8);
    const body = data.subarray(offset + 8, offset + 8 + length);
    if (crc32(data.subarray(offset + 4, offset + 8 + length)) !== data.readUInt32BE(end - 4)) return null;
    if (!header) {
      if (type !== 'IHDR' || length !== IHDR_LENGTH) return null;
      header = parseHeader(body);
      if (!header) return null;
    } else if (type === 'IHDR') {
      return null;
    } else if (type === 'PLTE') {
      if (palette || compressed.length > 0 || length === 0 || length % 3 !== 0 || length / 3 > 2 ** header.depth) {
        return null;
      }
      palette = true;
    } else if (type === 'IDAT') {
      if (compressed.length > 0 && previous !== 'IDAT') return null;
      compressed.push(body);
    } else if (type === 'IEND') {
      if (length !== 0) return null;
      ended = true;
    } else if (/^[A-Z]/.test(type) && !KNOWN_CRITICAL.has(type)) {
      return null;
    }
    previous = type;
    offset = end;
  }
  if (!header || !ended || compressed.length === 0 || (header.colorType === 3 && !palette)) return null;
  const layouts = layoutsOf(header);
  const expected = layouts.reduce((total, { rows, rowBytes }) => total + rows * rowBytes, 0);
  if (expected > MAX_DECODED_IMAGE_BYTES) return null;
  const decoded = await inflateAsync(Buffer.concat(compressed), { maxOutputLength: expected }).then(
    (output) => output,
    () => null,
  );
  if (decoded?.length !== expected || !hasValidFilters(decoded, layouts)) return null;
  return { width: header.width, height: header.height };
}

const STANDALONE_MARKERS = new Set([0x01, 0xd8, ...Array.from({ length: 8 }, (_, index) => 0xd0 + index)]);
const START_OF_SCAN = 0xda;
const END_OF_IMAGE = Buffer.from([0xff, 0xd9]);
const FRAME_MARKERS = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
const FRAME_HEADER_LENGTH = 8;

function inspectJpeg(data: Buffer): ImageInfo | null {
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) return null;
  let frame: ImageInfo | null = null;
  let offset = 2;
  while (offset + 1 < data.length) {
    if (data[offset] !== 0xff) return null;
    const marker = data[offset + 1] ?? 0;
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    offset += 2;
    if (STANDALONE_MARKERS.has(marker)) continue;
    if (offset + 2 > data.length) return null;
    const length = data.readUInt16BE(offset);
    if (length < 2 || offset + length > data.length) return null;
    if (FRAME_MARKERS.has(marker)) {
      if (frame || length < FRAME_HEADER_LENGTH + 1 || data[offset + 2] !== 8) return null;
      frame = { height: data.readUInt16BE(offset + 3), width: data.readUInt16BE(offset + 5) };
      if (!withinLimits(frame)) return null;
    }
    if (marker === START_OF_SCAN) {
      return frame && data.subarray(data.length - END_OF_IMAGE.length).equals(END_OF_IMAGE) ? frame : null;
    }
    offset += length;
  }
  return null;
}

export async function inspectImage(data: Buffer, contentType: ValidatedImageType): Promise<ImageInfo | null> {
  return contentType === 'image/png' ? inspectPng(data) : inspectJpeg(data);
}
