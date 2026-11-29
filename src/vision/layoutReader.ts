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
  /** That correlation (0 for a blank half). */
  score: number;
  /** Best correlation among the other counts. */
  runnerUp: number;
  /** Count of the runner-up. */
  runnerUpCount: number;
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

  const bestByCount = new Array<number>(16).fill(-Infinity);
  bestByCount[0] = 0;
  for (let k = 1; k <= 15; k++) {
    const tpl = LAYOUTS[k];
    for (const { S, area } of discs) {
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
              if (corr > bestByCount[k]) bestByCount[k] = corr;
            }
    }
  }

  let count = 1;
  for (let k = 2; k <= 15; k++) if (bestByCount[k] > bestByCount[count]) count = k;
  if (bestByCount[count] < MIN_SCORE) count = 0;
  let runnerUpCount = count === 0 ? 1 : 0;
  for (let k = 0; k <= 15; k++)
    if (k !== count && bestByCount[k] > bestByCount[runnerUpCount]) runnerUpCount = k;
  return {
    count,
    score: count === 0 ? 0 : bestByCount[count],
    runnerUp: bestByCount[runnerUpCount],
    runnerUpCount,
  };
}
