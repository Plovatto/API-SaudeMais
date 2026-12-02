import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { imagesOf } from '@/lab-simulator/images.js';
import { libraryEntryOf, libraryFiles, libraryImagesOf } from '@/lab-simulator/library.js';
import { seededRandom } from '@/lab-simulator/random.js';

const LIBRARY = new URL('../src/lab-simulator/library/', import.meta.url);
const JPEG_START = 'ffd8ff';
const MAX_BYTES = 2 * 1024 * 1024;

describe('image library', () => {
  it('has every mapped file as a small valid JPEG and no unused file', () => {
    const mapped = libraryFiles();
    for (const file of mapped) {
      const path = new URL(`${file}.jpg`, LIBRARY);
      expect(existsSync(path), file).toBe(true);
      const data = readFileSync(path);
      expect(data.subarray(0, 3).toString('hex'), file).toBe(JPEG_START);
      expect(data.length, file).toBeLessThan(MAX_BYTES);
    }
    const onDisk = readdirSync(LIBRARY).map((name) => name.replace(/\.jpg$/, ''));
    expect(onDisk.sort()).toEqual([...mapped].sort());
  });

  it.each([
    ['raio_x', 'radiografia de tórax'],
    ['raio_x_torax', 'radiografia de tórax'],
    ['raio_x_joelho', 'radiografia de joelho'],
    ['ultrassom_tireoide', 'ultrassonografia de tireoide'],
    ['ultrassom_transvaginal', 'ultrassonografia'],
    ['mamografia', 'mamografia'],
    ['ressonancia_cranio', 'ressonância magnética do crânio'],
    ['ressonancia_coluna', 'ressonância magnética da coluna'],
    ['tomografia_torax', 'tomografia de tórax'],
    ['tomografia_cranio', 'tomografia de crânio'],
    ['endoscopia', 'endoscopia digestiva'],
    ['densitometria', 'densitometria óssea'],
    ['holter', 'traçado de eletrocardiograma'],
  ])('uses a library picture for %s', (code, label) => {
    expect(libraryEntryOf(code)?.label).toBe(label);
    const [image] = imagesOf('EX-7F3K2Q', code);
    expect(image?.contentType).toBe('image/jpeg');
    expect(image?.extension).toBe('jpg');
    expect(image?.description).toContain('inteligência artificial');
  });

  it.each(['raio_x_panoramico', 'eletroencefalograma', 'espirometria', 'exame_novo_qualquer'])(
    'draws a picture by code for %s, which has no library picture',
    (code) => {
      const images = imagesOf('EX-7F3K2Q', code);
      expect(images.length).toBeGreaterThanOrEqual(1);
      for (const image of images) {
        expect(image.contentType).toBe('image/png');
        expect(image.description).toContain('gerada por código');
      }
    },
  );

  it('gives one or two different pictures and the same ones for the same exam', () => {
    const picks = (examCode: string) =>
      libraryImagesOf('raio_x', seededRandom(`${examCode}:images`))?.map((image) => image.sha256) ?? [];
    for (const code of ['EX-AAAAAA', 'EX-BBBBBB', 'EX-CCCCCC', 'EX-DDDDDD']) {
      const first = picks(code);
      expect(first.length).toBeGreaterThanOrEqual(1);
      expect(first.length).toBeLessThanOrEqual(2);
      expect(new Set(first).size).toBe(first.length);
      expect(picks(code)).toEqual(first);
    }
    const all = new Set(['EX-AAAAAA', 'EX-BBBBBB', 'EX-CCCCCC', 'EX-DDDDDD', 'EX-EEEEEE', 'EX-FFFFFF'].flatMap(picks));
    expect(all.size).toBeGreaterThan(1);
  });
});
