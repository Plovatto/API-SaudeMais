import { createHash } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
import { seededRandom, type Random } from './random.js';

export interface GeneratedImage {
  png: Buffer;
  sha256: string;
  description: string;
}

type Family = 'xray' | 'ultrasound' | 'slice' | 'trace';

const SIZE = 256;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const FAMILIES: [RegExp, Family, string][] = [
  [/^(raio_x|radiografia)/, 'xray', 'radiografia'],
  [/^(ultrassom|mamografia)/, 'ultrasound', 'ultrassonografia'],
  [/^(ressonancia|tomografia|endoscopia|densitometria)/, 'slice', 'corte de imagem'],
  [/^(eletro|holter|mapa|teste_ergometrico|espirometria|audiometria|campimetria|tonometria|bioimpedancia)/, 'trace', 'registro gráfico'],
];
const FALLBACK: [RegExp, Family, string] = [/./, 'slice', 'imagem'];

const clamp = (value: number) => Math.max(0, Math.min(255, Math.round(value)));

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, tail]);
}

function encodePng(pixels: Uint8Array): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(SIZE, 0);
  header.writeUInt32BE(SIZE, 4);
  header.set([8, 0, 0, 0, 0], 8);
  const rows = Buffer.alloc(SIZE * (SIZE + 1));
  for (let y = 0; y < SIZE; y += 1) {
    rows.set(pixels.subarray(y * SIZE, (y + 1) * SIZE), y * (SIZE + 1) + 1);
  }
  return Buffer.concat([
    PNG_SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const inEllipse = (x: number, y: number, cx: number, cy: number, rx: number, ry: number) =>
  ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;

type Shade = (x: number, y: number) => number;

function xrayShade(random: Random): Shade {
  const shift = (random() - 0.5) * 12;
  return (x, y) => {
    if (!inEllipse(x, y, 128, 130, 112, 118)) return 12;
    const lung =
      inEllipse(x, y, 82 + shift, 125, 42, 78) || inEllipse(x, y, 174 + shift, 125, 42, 78) ? 55 : 125;
    const rib = 18 * Math.sin(y / 5.5 + (x < 128 ? 0 : 0.8)) * (lung === 55 ? 1 : 0.2);
    const spine = Math.abs(x - 128) < 9 ? 55 : 0;
    return lung + rib + spine;
  };
}

function ultrasoundShade(random: Random): Shade {
  const cystX = 80 + random() * 96;
  const cystY = 90 + random() * 90;
  return (x, y) => {
    const dx = x - 128;
    const angle = Math.atan2(dx, y + 30);
    if (Math.abs(angle) > 0.62 || y > 244) return 0;
    const depth = 1 - y / 300;
    const cyst = inEllipse(x, y, cystX, cystY, 20, 14) ? 0.15 : 1;
    return 95 * depth * cyst + 28;
  };
}

function sliceShade(random: Random): Shade {
  const ventricle = 8 + random() * 6;
  return (x, y) => {
    if (!inEllipse(x, y, 128, 128, 100, 116)) return 6;
    if (!inEllipse(x, y, 128, 128, 90, 106)) return 215;
    const dark = inEllipse(x, y, 108, 118, ventricle, ventricle * 2.4) || inEllipse(x, y, 148, 118, ventricle, ventricle * 2.4);
    const fold = 10 * Math.sin(x / 9) * Math.cos(y / 11);
    return (dark ? 38 : 120) + fold;
  };
}

function traceShade(random: Random): Shade {
  const period = 14 + random() * 10;
  const amplitude = 26 + random() * 24;
  const beat = 52 + Math.floor(random() * 24);
  const curve = (x: number) => {
    const spike = x % beat < 5 ? -70 * Math.sin(((x % beat) / 5) * Math.PI) : 0;
    return 128 - amplitude * Math.sin(x / period) + spike;
  };
  return (x, y) => {
    if (Math.abs(y - curve(x)) < 1.6) return 18;
    return x % 16 === 0 || y % 16 === 0 ? 205 : 238;
  };
}

const shades: Record<Family, (random: Random) => Shade> = {
  trace: traceShade,
  xray: xrayShade,
  ultrasound: ultrasoundShade,
  slice: sliceShade,
};

export function familyOf(examTypeCode: string) {
  return FAMILIES.find(([pattern]) => pattern.test(examTypeCode)) ?? FALLBACK;
}

export function imagesOf(examCode: string, examTypeCode: string): GeneratedImage[] {
  const random = seededRandom(`${examCode}:images`);
  return Array.from({ length: 1 + Math.floor(random() * 2) }, () => imageOf(examTypeCode, random));
}

export function imageOf(examTypeCode: string, random: Random): GeneratedImage {
  const [, family, label] = familyOf(examTypeCode);
  const shade = shades[family](random);
  const pixels = new Uint8Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) pixels[y * SIZE + x] = clamp(shade(x, y) + (random() - 0.5) * 34);
  }
  const png = encodePng(pixels);
  return {
    png,
    sha256: createHash('sha256').update(png).digest('hex'),
    description: `Ilustração de demonstração de ${label}, gerada por código; não é um exame real.`,
  };
}
