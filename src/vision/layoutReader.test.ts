import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { analyzeImage, type ImageDataLike } from './pipCounter.ts';
import { readHalf } from './layoutReader.ts';

/**
 * The layout-first reader against the same photos as the pip counter. It reads each
 * half found by its divider bar, so these check every tile's pair, not just totals.
 */

const loadPng = (name: string): ImageDataLike => {
  const png = PNG.sync.read(readFileSync(new URL(`../../test-images/${name}`, import.meta.url)));
  return { data: new Uint8ClampedArray(png.data), width: png.width, height: png.height };
};

/** Area-average downscale. */
const shrink = (img: ImageDataLike, f: number): ImageDataLike => {
  const w = Math.round(img.width * f);
  const h = Math.round(img.height * f);
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const acc = [0, 0, 0];
      let n = 0;
      for (let yy = Math.floor(y / f); yy < Math.ceil((y + 1) / f); yy++)
        for (let xx = Math.floor(x / f); xx < Math.ceil((x + 1) / f); xx++) {
          const j = (yy * img.width + xx) * 4;
          for (let c = 0; c < 3; c++) acc[c] += img.data[j + c];
          n++;
        }
      const k = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) out[k + c] = acc[c] / n;
      out[k + 3] = 255;
    }
  return { data: out, width: w, height: h };
};

/** Each tile as "low|high", read by the layout reader, sorted. */
function readTiles(img: ImageDataLike): string[] {
  const res = analyzeImage(img, { whiteThreshold: 180, autoWhite: true });
  const N = img.width * img.height;
  const V = new Uint8Array(N);
  const Sat = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const r = img.data[i * 4];
    const g = img.data[i * 4 + 1];
    const b = img.data[i * 4 + 2];
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    V[i] = mx;
    Sat[i] = mx ? Math.round((255 * (mx - mn)) / mx) : 0;
  }
  return res.dominoes
    .map((d) => {
      const h = ([0, 1] as const).map(
        (s) => readHalf(V, Sat, img.width, img.height, d, s)?.count ?? d.halves[s].length,
      );
      return h.sort((a, b) => a - b).join('|');
    })
    .sort();
}

const tiles = (t: string) =>
  t
    .split(' ')
    .map((d) =>
      d
        .split('|')
        .map(Number)
        .sort((a, b) => a - b)
        .join('|'),
    )
    .sort();

const PHOTOS = [
  ['whiteset-11tiles-expect145.png', '15|15 4|3 1|1 6|15 2|0 0|8 11|5 1|9 9|11 11|4 4|10'],
  ['whiteset-4tiles-scattered-expect56.png', '11|3 2|8 3|14 0|15'],
  ['whiteset-5tiles-angled-expect61.png', '3|12 3|4 7|6 11|5 7|3'],
  ['whiteset-4tiles-pale-expect70.png', '9|12 8|14 2|13 12|0'],
  ['whiteset-3tiles-expect25.png', '9|7 0|5 2|2'],
  // The older set: different pip sizes and colours, same layouts.
  ['crop4-6tiles-low-expect12.png', '0|0 0|1 1|1 0|2 1|2 2|2'],
] as const;

describe('layout-first reader', () => {
  for (const [file, want] of PHOTOS)
    it(`reads every tile of ${want}`, () => {
      expect(readTiles(loadPng(file))).toEqual(tiles(want));
    });

  it('reads the tiles the blob counter gets wrong on a smaller photo', () => {
    // Three quarters size: the blob counter finds 4 on a 3 (62 pips for 61).
    expect(readTiles(shrink(loadPng('whiteset-5tiles-angled-expect61.png'), 0.75))).toEqual(
      tiles('3|12 3|4 7|6 11|5 7|3'),
    );
  });
});
