import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { analyzeImage, tileCounts, type ImageDataLike } from './pipCounter.ts';
import { LAYOUTS } from './layouts.ts';

/**
 * Photos of Jordan's actual double-15 set, plus synthetic tiles for the cases the
 * photos do not cover. Every case runs with `autoWhite`, which is what the app does
 * with a fresh photo.
 *
 * Ground truth comes from the file names: a tile written `c|r` has c pips on its top
 * half and r on its bottom, so its total is c + r.
 */

const loadPng = (name: string): ImageDataLike => {
  const png = PNG.sync.read(
    readFileSync(new URL(`../../test-images/${name}`, import.meta.url)),
  );
  return {
    data: new Uint8ClampedArray(png.data),
    width: png.width,
    height: png.height,
  };
};

const PHOTOS = [
  {
    file: 'crop1-4tiles-14-15-expect60.png',
    tiles: '0|14 1|14 0|15 1|15',
    note: 'four packed tiles touching each other, with neighbour slivers at the edges',
    expected: 60,
  },
  {
    file: 'crop2-4tiles-threes-clipped-expect18.png',
    tiles: '0|3 1|3 2|3 3|3',
    note: 'four tiles in a row, faces clipped by the top and bottom of the frame',
    expected: 18,
  },
  {
    file: 'crop3-4tiles-13s-clipped-expect98.png',
    tiles: '10|13 11|13 12|13 13|13',
    note: 'packed orange / dark red / gray / olive pips, faces clipped by the frame',
    expected: 98,
  },
  {
    file: 'crop4-6tiles-low-expect12.png',
    tiles: '0|0 0|1 1|1 0|2 1|2 2|2',
    note: 'six tiles in a staircase on bare wood',
    expected: 12,
  },
  {
    file: 'whiteset-11tiles-expect145.png',
    tiles: '15|15 4|3 1|1 6|15 2|0 0|8 11|5 1|9 9|11 11|4 4|10',
    note: 'newer white set: big dark recessed pips with shaded gaps, pips touching the divider, dark crevices where tile corners meet',
    expected: 145,
  },
  // Straight from the camera roll, scaled as the app does (1200 px long side).
  {
    file: 'whiteset-4tiles-scattered-expect56.png',
    tiles: '11|3 2|8 3|14 0|15',
    note: 'white set, tiles at different angles, pips touching diagonal dividers',
    expected: 56,
  },
  {
    file: 'whiteset-5tiles-angled-expect61.png',
    tiles: '3|12 3|4 7|6 11|5 7|3',
    note: 'white set, five rotated tiles touching, pale gray 12s',
    expected: 61,
  },
  {
    file: 'whiteset-4tiles-pale-expect70.png',
    tiles: '9|12 8|14 2|13 12|0',
    note: 'white set, pale gray and light blue pips, warm light',
    expected: 70,
  },
  {
    file: 'whiteset-8tiles-expect118.png',
    tiles: '11|11 4|12 2|3 1|10 3|10 7|5 5|15 12|7',
    note: 'white set, eight tiles at many angles, two pairs touching',
    expected: 118,
  },
  {
    file: 'whiteset-6tiles-expect100.png',
    tiles: '12|15 14|4 11|10 0|6 11|0 11|6',
    note: 'white set, landscape, two blanks and three 11s',
    expected: 100,
  },
  {
    file: 'whiteset-6tiles-expect86.png',
    tiles: '5|4 3|8 9|12 11|3 2|8 8|13',
    note: 'white set, tilted tiles, an 8 and a 12 on a diagonal',
    expected: 86,
  },
  {
    file: 'whiteset-3tiles-bluecast-expect49.png',
    tiles: '7|15 4|3 8|12',
    note: 'white set under a blue colour cast: the faces read as pale blue, not white',
    expected: 49,
  },
  {
    file: 'whiteset-4tiles-expect66.png',
    tiles: '9|9 4|6 14|11 0|13',
    note: 'white set, four tiles touching in a row, one shifted',
    expected: 66,
  },
  {
    file: 'whiteset-5tiles-expect93.png',
    tiles: '15|2 14|3 5|11 0|15 14|14',
    note: 'white set on a worn, pale table, two tiles touching',
    expected: 93,
  },
  {
    file: 'whiteset-3tiles-expect25.png',
    tiles: '9|7 0|5 2|2',
    note: 'white set, three tiles on a glossy table',
    expected: 25,
  },
] as const;

describe('analyzeImage on photos of the real set', () => {
  for (const photo of PHOTOS) {
    it(`counts ${photo.expected} pips on ${photo.tiles} (${photo.note})`, () => {
      const image = loadPng(photo.file);
      const res = analyzeImage(image, { whiteThreshold: 180, autoWhite: true });

      expect(res.pips.length).toBe(photo.expected);
      // autoWhite must land inside the slider's range, and find something.
      expect(res.whiteThreshold).toBeGreaterThanOrEqual(150);
      expect(res.whiteThreshold).toBeLessThanOrEqual(240);
      expect(res.tiles.length).toBeGreaterThan(0);
    });
  }

  // The white set: every tile is found by its divider bar, each half holds the right
  // pips, and every half fits its number's layout, so nothing is flagged.
  for (const photo of PHOTOS.filter((p) => p.file.startsWith('whiteset'))) {
    it(`finds each tile of ${photo.tiles} by its bar and flags nothing`, () => {
      const res = analyzeImage(loadPng(photo.file), { whiteThreshold: 180, autoWhite: true });
      const halves = (t: string) =>
        t
          .split(' ')
          .map((d) => d.split('|').map(Number).sort((a, b) => a - b).join('|'))
          .sort();
      expect(
        res.dominoes
          .map((d) => [d.halves[0].length, d.halves[1].length].sort((a, b) => a - b).join('|'))
          .sort(),
      ).toEqual(halves(photo.tiles));
      const flagged = res.dominoes.flatMap((d) => d.checks.filter((c) => c && !c.fits));
      expect(flagged).toEqual([]);
    });
  }
});

/** Area-average downscale, as a phone does when a photo is smaller in frame. */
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

describe('a photo the blob counter miscounted', () => {
  it('is read right by layout, with nothing flagged', () => {
    // Photo 2 at three quarters size: blob counting put 4 on a 3 (62 for 61).
    const res = analyzeImage(shrink(loadPng('whiteset-5tiles-angled-expect61.png'), 0.75), {
      whiteThreshold: 180,
      autoWhite: true,
    });
    expect(res.pips.length).toBe(61);
    expect(res.dominoes.flatMap((d) => d.checks.filter((c) => c && !c.fits))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Synthetic tiles: a tan table, cream faces, dark pips. Built here rather than
// committed as fixtures.
// ---------------------------------------------------------------------------

type Rgb = readonly [number, number, number];
const TABLE: Rgb = [200, 160, 120];
const FACE: Rgb = [245, 243, 236];

interface Canvas {
  image: ImageDataLike;
  rect: (x0: number, y0: number, x1: number, y1: number, c: Rgb) => Canvas;
  disc: (cx: number, cy: number, r: number, c: Rgb) => Canvas;
}

function canvas(width: number, height: number): Canvas {
  const data = new Uint8ClampedArray(width * height * 4);
  const put = (x: number, y: number, c: Rgb): void => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const j = (y * width + x) * 4;
    data[j] = c[0];
    data[j + 1] = c[1];
    data[j + 2] = c[2];
    data[j + 3] = 255;
  };
  const self: Canvas = {
    image: { data, width, height },
    rect(x0, y0, x1, y1, c) {
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) put(x, y, c);
      return self;
    },
    disc(cx, cy, r, c) {
      for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++)
        for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++)
          if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) put(x, y, c);
      return self;
    },
  };
  return self.rect(0, 0, width - 1, height - 1, TABLE);
}

/**
 * Draws an upright domino centred at (cx, cy) the way real ones are: a face 1.32 bar
 * lengths wide and 2.62 long, a thin black bar across the middle, and each half's
 * pips at the standard layout positions (layouts.ts), pip radius given per count in
 * bar lengths. `counts` is [top, bottom].
 */
function domino(
  c: Canvas,
  cx: number,
  cy: number,
  bar: number,
  counts: [number, number],
  pipR: (k: number) => number,
  colours: [Rgb, Rgb],
): void {
  const hw = Math.round(0.66 * bar);
  const hl = Math.round(1.31 * bar);
  c.rect(cx - hw, cy - hl, cx + hw, cy + hl, FACE);
  c.rect(cx - bar / 2, cy - Math.round(0.045 * bar), cx + bar / 2, cy + Math.round(0.045 * bar), [
    22, 20, 20,
  ]);
  ([0, 1] as const).forEach((h) => {
    const sgn = h === 0 ? -1 : 1;
    for (const [x, y] of LAYOUTS[counts[h]])
      c.disc(cx + x * bar, cy + sgn * y * bar, pipR(counts[h]) * bar, colours[h]);
  });
}

describe('analyzeImage on synthetic tiles', () => {
  it('finds two separate faces and splits their pips 3 and 5', () => {
    const c = canvas(400, 300);
    c.rect(40, 40, 200, 130, FACE).rect(230, 160, 360, 250, FACE);
    const dark: Rgb = [22, 20, 20];
    for (const [x, y] of [
      [75, 60],
      [120, 85],
      [165, 110],
    ])
      c.disc(x, y, 7, dark);
    for (const [x, y] of [
      [258, 185],
      [332, 185],
      [295, 205],
      [258, 225],
      [332, 225],
    ])
      c.disc(x, y, 7, dark);

    const res = analyzeImage(c.image, { whiteThreshold: 180, autoWhite: true });

    expect(res.tiles).toHaveLength(2);
    expect(res.pips).toHaveLength(8);
    expect(res.pips.every((p) => p.tile !== null)).toBe(true);
    expect(tileCounts(res.pips, res.tiles.length).sort((a, b) => a - b)).toEqual([3, 5]);
  });

  it('counts a packed 15-pip half and a pale 12-pip half, and reads their colours', () => {
    // The hard real-world shape: light tan 15s packed beside pale gray 12s, either
    // side of a black divider bar.
    const c = canvas(400, 520);
    domino(c, 200, 260, 120, [15, 12], (k) => (k >= 13 ? 0.1 : 0.105), [
      [190, 160, 120],
      [170, 170, 170],
    ]);

    const res = analyzeImage(c.image, { whiteThreshold: 180, autoWhite: true });

    expect(res.tiles).toHaveLength(1);
    expect(res.pips).toHaveLength(27);
    const above = res.pips.filter((p) => p.y < 260).length;
    expect([above, res.pips.length - above]).toEqual([15, 12]);

    // Colour is exposed per half: tan reads warm, gray reads neutral.
    const halves = res.tiles[0].halves;
    const warm = halves.find((h) => h && h.sat > 40);
    const neutral = halves.find((h) => h && h.sat <= 40);
    expect(warm?.hue).toBeCloseTo(34, -1);
    expect(neutral?.sat).toBeLessThan(10);
  });

  it('splits blobs where pips touch instead of dropping them', () => {
    const c = canvas(500, 320);
    c.rect(50, 50, 450, 270, FACE);
    const purple: Rgb = [40, 30, 120];
    const r = 16;
    for (const x of [100, 180, 260]) c.disc(x, 90, r, purple); // isolated
    for (const x of [340, 340 + 2 * r - 2]) c.disc(x, 90, r, purple); // touching pair
    for (let i = 0; i < 3; i++) c.disc(120 + i * (2 * r - 2), 200, r, purple); // run of 3

    const res = analyzeImage(c.image, { whiteThreshold: 180, autoWhite: true });

    expect(res.pips).toHaveLength(8);
    expect(res.pips.every((p) => p.tile === 0)).toBe(true);
  });

  it('counts a pip touching a thin divider line once, and never the line itself', () => {
    // The newer white set: big pips on low halves and a long, thin black divider that
    // pips often touch. Bar + pip used to threshold into one blob that was either
    // dropped (losing the pip) or split along the bar (inventing 2-3 pips).
    const c = canvas(620, 520);
    const big = () => 0.17; // pips big enough that the row nearest the bar touches it
    domino(c, 170, 260, 120, [7, 2], big, [
      [90, 90, 95],
      [20, 60, 30],
    ]);
    domino(c, 450, 260, 120, [2, 3], big, [
      [20, 60, 30],
      [120, 40, 50],
    ]);

    const res = analyzeImage(c.image, { whiteThreshold: 180, autoWhite: true });

    expect(res.dominoes).toHaveLength(2);
    expect(
      res.dominoes
        .map((d) => d.halves[0].length + d.halves[1].length)
        .sort((a, b) => a - b),
    ).toEqual([5, 9]);
    // Nothing is placed on the bar itself.
    expect(res.pips.filter((p) => Math.abs(p.y - 260) < 4)).toHaveLength(0);
  });
});
