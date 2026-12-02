import { readFileSync } from 'node:fs';
import { generatedImage, type GeneratedImage } from './generated-image.js';
import type { Random } from './random.js';

interface Entry {
  pattern: RegExp;
  files: string[];
  label: string;
}

const ENTRIES: Entry[] = [
  { pattern: /^raio_x.*joelho/, files: ['raio-x-joelho-1'], label: 'radiografia de joelho' },
  { pattern: /^raio_x.*coluna/, files: ['raio-x-coluna-1'], label: 'radiografia da coluna' },
  { pattern: /^raio_x_panoramico/, files: [], label: '' },
  {
    pattern: /^raio_x/,
    files: ['raio-x-torax-1', 'raio-x-torax-2', 'raio-x-torax-3'],
    label: 'radiografia de tórax',
  },
  { pattern: /^ultrassom_tireoide/, files: ['ultrassom-tireoide-1'], label: 'ultrassonografia de tireoide' },
  { pattern: /^ultrassom/, files: ['ultrassom-abdome-1', 'ultrassom-abdome-2'], label: 'ultrassonografia' },
  { pattern: /^mamografia/, files: ['mamografia-1'], label: 'mamografia' },
  { pattern: /^ressonancia.*joelho/, files: ['ressonancia-joelho-1'], label: 'ressonância magnética do joelho' },
  { pattern: /^ressonancia.*coluna/, files: ['ressonancia-coluna-1'], label: 'ressonância magnética da coluna' },
  {
    pattern: /^ressonancia/,
    files: ['ressonancia-cranio-1'],
    label: 'ressonância magnética do crânio',
  },
  { pattern: /^tomografia.*torax/, files: ['tomografia-torax-1'], label: 'tomografia de tórax' },
  { pattern: /^tomografia/, files: ['tomografia-cranio-1'], label: 'tomografia de crânio' },
  { pattern: /^endoscopia/, files: ['endoscopia-1'], label: 'endoscopia digestiva' },
  { pattern: /^densitometria/, files: ['densitometria-1'], label: 'densitometria óssea' },
  {
    pattern: /^(eletrocardiograma|holter|mapa|teste_ergometrico)/,
    files: ['eletrocardiograma-1', 'eletrocardiograma-2'],
    label: 'traçado de eletrocardiograma',
  },
];

const cache = new Map<string, Buffer>();

const read = (file: string): Buffer => {
  const cached = cache.get(file);
  if (cached) return cached;
  const data = readFileSync(new URL(`./library/${file}.jpg`, import.meta.url));
  cache.set(file, data);
  return data;
};

export const libraryEntryOf = (examTypeCode: string) =>
  ENTRIES.find(({ pattern }) => pattern.test(examTypeCode));

export function libraryImagesOf(examTypeCode: string, random: Random): GeneratedImage[] | undefined {
  const entry = libraryEntryOf(examTypeCode);
  if (!entry || entry.files.length === 0) return undefined;
  const count = Math.min(entry.files.length, 1 + Math.floor(random() * 2));
  const first = Math.floor(random() * entry.files.length);
  return Array.from({ length: count }, (_, offset) => {
    const file = entry.files[(first + offset) % entry.files.length] ?? '';
    return generatedImage(
      read(file),
      'image/jpeg',
      `Ilustração de demonstração de ${entry.label}, gerada por inteligência artificial; não é um exame real.`,
    );
  });
}

export const libraryFiles = (): string[] => [...new Set(ENTRIES.flatMap(({ files }) => files))];
