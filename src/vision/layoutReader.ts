/**
 * Layout-first reading of a domino half (prototype).
 *
 * Instead of finding dark blobs and counting them, take the half's frame from its
 * divider bar, resample the half into a canonical grid of "pip-ness", and ask which
 * of the 16 layouts explains it best. Set-agnostic: the layouts are shared by every
 * set, but pip size and colour are not, so pip size is searched per half (relative to
 * the tile) and pip-ness is any contrast with the face, darker or more coloured.
 *
 * Score: correlation between the pip-ness grid and the layout drawn as discs. For a
 * disc template that is (mean pip-ness inside the discs - mean overall) scaled by
 * sqrt(f / (1 - f)) / sd, where f is the share of the grid the discs cover, so each
 * candidate needs only one disc-sum lookup per pip.
 */

import { LAYOUTS } from './layouts.ts';

/** What the reader needs to know about a tile: its frame. */
export interface TileFrame {
  cx: number;
  cy: number;
  /** Unit vector along the bar. */
  ux: number;
  uy: number;
  /** Bar length in pixels: the unit of the half frame. */
  scale: number;
}

export interface HalfRead {
  /** Count whose layout correlates best. */
  count: number;
  /** That correlation (the blank cutoff for a blank half). */
  score: number;
  /** Best correlation among the other counts. */
  runnerUp: number;
  /** Count of the runner-up. */
  runnerUpCount: number;
  /**
   * True when the call between `count` and `runnerUpCount` came down to a spot that
   * is neither clearly a pip nor clearly bare face: show it to a person.
   */
  unsure: boolean;
  /** Where the chosen layout's pips sit, in image pixels, with their radius. */
  pips: { x: number; y: number; r: number }[];
}

/** Grid step, in bar lengths. */
const STEP = 0.025;
/** The half's sampled area, in bar lengths: across, and out from the bar. */
const X_MAX = 0.6;
const Y_MIN = 0.09;
const Y_MAX = 1.25;
/** Pip radii tried, in bar lengths (sets differ; low numbers have bigger pips). */
const RADII = [0.065, 0.085, 0.105, 0.125];
/** Small slides and stretches tried around the bar-given position. */
const SHIFTS = [-0.06, -0.03, 0, 0.03, 0.06];
const STRETCHES = [0.92, 1, 1.08];
/**
 * A half is blank when no layout correlates at least this well. Measured: halves
 * with pips score 0.40+, blank halves 0.03-0.23 (the face's own shading and edge).
 */
const MIN_SCORE = 0.3;

/** Top two layouts closer than this (in correlation) go to the spot test. */
const SPOT_TEST_MARGIN = 0.05;
/** Template positions this close (bar lengths) are the same spot in two layouts. */
const SAME_SPOT = 0.06;
/** Outside a subset pair, top two layouts this close in correlation are unsure. */
const UNSURE_MARGIN = 0.015;
/** A spot test this close to its cut leaves the half unsure. */
const SPOT_UNSURE = 0.25;

const NX = Math.round((2 * X_MAX) / STEP) + 1;
const NY = Math.round((Y_MAX - Y_MIN) / STEP) + 1;

function percentile(vals: Float32Array, q: number): number {
  const s = Float32Array.from(vals).sort();
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
}

/**
 * Reads one half (side 0: v < 0, side 1: v > 0) from brightness V and saturation
 * Sat (0-255, W x H). Returns null if the half runs off the photo.
 */
export function readHalf(
  V: Uint8Array,
  Sat: Uint8Array,
  W: number,
  H: number,
  d: TileFrame,
  side: 0 | 1,
): HalfRead | null {
  const sgn = side === 0 ? -1 : 1;
  const nx = -d.uy * sgn;
  const ny = d.ux * sgn;
  const N = NX * NY;
  const gv = new Float32Array(N);
  const gs = new Float32Array(N);
  for (let j = 0; j < NY; j++)
    for (let i = 0; i < NX; i++) {
      const x = -X_MAX + i * STEP;
      const y = Y_MIN + j * STEP;
      const px = d.cx + d.scale * (x * d.ux + y * nx);
      const py = d.cy + d.scale * (x * d.uy + y * ny);
      if (px < 0 || py < 0 || px > W - 2 || py > H - 2) return null;
      // Bilinear sample.
      const x0 = Math.floor(px);
      const y0 = Math.floor(py);
      const fx = px - x0;
      const fy = py - y0;
      const k = y0 * W + x0;
      const bil = (A: Uint8Array) =>
        (A[k] * (1 - fx) + A[k + 1] * fx) * (1 - fy) + (A[k + W] * (1 - fx) + A[k + W + 1] * fx) * fy;
      gv[j * NX + i] = bil(V);
      gs[j * NX + i] = bil(Sat);
    }

  // The face: most of a half is face, so a high brightness percentile and a low
  // saturation percentile describe it whatever colour the pips are.
  const faceV = Math.max(1, percentile(gv, 0.75));
  const faceS = percentile(gs, 0.25);
  const P = new Float32Array(N);
  let sum = 0;
  let sum2 = 0;
  for (let q = 0; q < N; q++) {
    const p = Math.min(1, Math.max(0, (faceV - gv[q]) / faceV) + Math.max(0, gs[q] - faceS) / 255);
    P[q] = p;
    sum += p;
    sum2 += p * p;
  }
  const mean = sum / N;
  const sd = Math.sqrt(Math.max(1e-9, sum2 / N - mean * mean));

  // Disc sums of P for each radius, at every grid cell.
  const discs = RADII.map((r) => {
    const rc = r / STEP;
    const offs: number[] = [];
    const R = Math.ceil(rc);
    for (let dy = -R; dy <= R; dy++)
      for (let dx = -R; dx <= R; dx++) if (dx * dx + dy * dy <= rc * rc) offs.push(dx, dy);
    const area = offs.length / 2;
    const S = new Float32Array(N);
    for (let j = 0; j < NY; j++)
      for (let i = 0; i < NX; i++) {
        let s = 0;
        for (let o = 0; o < offs.length; o += 2) {
          const ii = i + offs[o];
          const jj = j + offs[o + 1];
          if (ii >= 0 && jj >= 0 && ii < NX && jj < NY) s += P[jj * NX + ii];
        }
        S[j * NX + i] = s;
      }
    return { S, area };
  });

  // "Blank" is a candidate too, scoring exactly the cutoff, so its margin over the
  // best layout is measured like any other count's.
  const bestByCount = new Array<number>(16).fill(-Infinity);
  bestByCount[0] = MIN_SCORE;
  const place: { m: number; s: number; dx: number; dy: number; r: number }[] = [];
  for (let k = 1; k <= 15; k++) {
    const tpl = LAYOUTS[k];
    for (const [ri, { S, area }] of discs.entries()) {
      const f = (k * area) / N;
      if (f >= 0.9) continue;
      const gain = Math.sqrt(f / (1 - f)) / sd;
      for (const m of [1, -1])
        for (const s of STRETCHES)
          for (const dx of SHIFTS)
            for (const dy of SHIFTS) {
              let inSum = 0;
              let ok = true;
              for (const [x, y] of tpl) {
                const i = Math.round((m * x * s + dx + X_MAX) / STEP);
                const j = Math.round((y * s + dy - Y_MIN) / STEP);
                if (i < 0 || j < 0 || i >= NX || j >= NY) {
                  ok = false;
                  break;
                }
                inSum += S[j * NX + i];
              }
              if (!ok) continue;
              const corr = (inSum / (k * area) - mean) * gain;
              if (corr > bestByCount[k]) {
                bestByCount[k] = corr;
                place[k] = { m, s, dx, dy, r: RADII[ri] };
              }
            }
    }
  }

  let count = 0;
  for (let k = 1; k <= 15; k++) if (bestByCount[k] > bestByCount[count]) count = k;
  let runnerUpCount = count === 0 ? 1 : 0;
  for (let k = 0; k <= 15; k++)
    if (k !== count && bestByCount[k] > bestByCount[runnerUpCount]) runnerUpCount = k;

  // A close call between two layouts is almost always "one is the other plus a pip"
  // (15 vs 14, 11 vs 10): a single disc barely moves a correlation over 15. So look
  // where they differ instead: is there a pip-strength mark at the spots only one
  // of them has, compared with the pips both have?
  // Other close calls (8 vs 10 sit on different grids, so their differing spots lie
  // next to real pips) keep the correlation's verdict, and only a near-tie is unsure.
  let unsure = bestByCount[count] - bestByCount[runnerUpCount] < UNSURE_MARGIN;
  if (
    count > 0 &&
    runnerUpCount > 0 &&
    bestByCount[count] - bestByCount[runnerUpCount] < SPOT_TEST_MARGIN
  ) {
    const spotP = (k: number, [x, y]: readonly [number, number]): number => {
      const pl = place[k];
      const ri = RADII.indexOf(pl.r);
      const i = Math.round((pl.m * x * pl.s + pl.dx + X_MAX) / STEP);
      const j = Math.round((y * pl.s + pl.dy - Y_MIN) / STEP);
      if (i < 0 || j < 0 || i >= NX || j >= NY) return 0;
      return discs[ri].S[j * NX + i] / discs[ri].area;
    };
    const big = Math.max(count, runnerUpCount);
    const small = Math.min(count, runnerUpCount);
    const near = (a: readonly [number, number], b: readonly [number, number]) =>
      Math.hypot(a[0] - b[0], a[1] - b[1]) < SAME_SPOT;
    const bigOnly = LAYOUTS[big].filter((a) => !LAYOUTS[small].some((b) => near(a, b)));
    const smallOnly = LAYOUTS[small].filter((a) => !LAYOUTS[big].some((b) => near(a, b)));
    const shared = LAYOUTS[big].filter((a) => LAYOUTS[small].some((b) => near(a, b)));
    const avg = (k: number, pts: readonly (readonly [number, number])[]) =>
      pts.length ? pts.reduce((t, q) => t + spotP(k, q), 0) / pts.length : 0;
    const pipLevel = shared.length ? avg(big, shared) : Math.max(avg(big, bigOnly), avg(small, smallOnly));
    if (pipLevel > 0 && bigOnly.length && !smallOnly.length) {
      // The small layout is the big one minus some pips. About 1 when those extra
      // pips are there, about 0 when they are not.
      const e = avg(big, bigOnly) / pipLevel;
      const cut = 0.5;
      const winner = e > cut ? big : small;
      if (winner !== count) {
        runnerUpCount = count;
        count = winner;
      }
      unsure = Math.abs(e - cut) < SPOT_UNSURE;
    }
  }
  const pl = place[count];
  const pips = pl
    ? LAYOUTS[count].map(([x, y]) => {
        const hx = pl.m * x * pl.s + pl.dx;
        const hy = y * pl.s + pl.dy;
        return {
          x: d.cx + d.scale * (hx * d.ux + hy * nx),
          y: d.cy + d.scale * (hx * d.uy + hy * ny),
          r: pl.r * d.scale,
        };
      })
    : [];
  return {
    count,
    score: bestByCount[count],
    runnerUp: bestByCount[runnerUpCount],
    runnerUpCount,
    unsure,
    pips,
  };
}
