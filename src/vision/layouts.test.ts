import { describe, expect, it } from 'vitest';
import { LAYOUTS, checkHalf } from './layouts.ts';

type Pt = readonly [number, number];

/** Mirror, stretch and shift a layout the way a real photo does. */
const place = (pts: readonly Pt[], mirror: number, scale: number, dx: number, dy: number): Pt[] =>
  pts.map(([x, y]) => [mirror * x * scale + dx, y * scale + dy] as const);

/**
 * Layouts where dropping one pip leaves exactly another number's layout (a 9 without
 * its centre is an 8). No layout check can see those; colour might, later.
 */
const isSubset = (k: number, dropped: Pt): boolean => {
  const rest = LAYOUTS[k].filter((p) => p !== dropped);
  return checkHalf(rest).fits;
};

describe('pip layouts of the white set', () => {
  it('has one layout per number, 0 to 15, with that many pips', () => {
    expect(LAYOUTS).toHaveLength(16);
    LAYOUTS.forEach((l, k) => expect(l).toHaveLength(k));
  });

  it('fits every layout to itself, mirrored, stretched and shifted', () => {
    for (let k = 0; k <= 15; k++)
      for (const [m, s, dx, dy] of [
        [1, 1, 0, 0],
        [-1, 1.12, 0.04, -0.03],
        [1, 0.9, -0.05, 0.05],
      ])
        expect(checkHalf(place(LAYOUTS[k], m, s, dx, dy)), `layout ${k}`).toEqual({
          count: k,
          fits: true,
          suggestion: null,
        });
  });

  it('flags a half with one pip missed and suggests the full count', () => {
    for (let k = 1; k <= 15; k++)
      for (const dropped of LAYOUTS[k]) {
        if (isSubset(k, dropped)) continue;
        const pts = place(
          LAYOUTS[k].filter((p) => p !== dropped),
          -1,
          1.05,
          0.02,
          0,
        );
        expect(checkHalf(pts), `${k} without (${dropped})`).toEqual({
          count: k - 1,
          fits: false,
          suggestion: k,
        });
      }
  });

  it('flags a half with one extra dot and suggests the count without it', () => {
    // A dot out by the tile's edge, where corner crevices and a neighbour's pips land.
    // (A blank plus one dot is left out: that reads equally well as a 2 with one pip
    // missed, and "missed" wins ties.)
    const got: string[] = [];
    for (let k = 1; k <= 14; k++) {
      const c = checkHalf([...LAYOUTS[k], [0.56, 0.08] as const]);
      got.push(`${k}: ${c.fits ? 'fits' : `flag->${c.suggestion}`}`);
    }
    expect(got).toEqual(Array.from({ length: 14 }, (_, i) => `${i + 1}: flag->${i + 1}`));
  });

  it('flags without a suggestion when the pips are far from any layout', () => {
    // The top two rows of a 12 (the rest fused into one blob on a small photo).
    const twelve = LAYOUTS[12];
    const c = checkHalf([0, 1, 2, 3, 4, 5].map((i) => twelve[i]));
    expect(c).toEqual({ count: 6, fits: false, suggestion: null });
  });
});
