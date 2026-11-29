/**
 * Standard double-15 pip layouts (shared across sets; only pip size and colour
 * differ), and a check of one half against them.
 *
 * Coordinates are in a half's own frame, in units of the divider bar's length:
 * x runs across the tile (along the bar), y runs away from the bar. Measured on the
 * white set from
 * six photos (583 pips). Each number has exactly one layout; the only freedom is a
 * mirror in x, because which end of the bar is "left" depends on how the tile lies.
 *
 *   0-9    on a 3 x 3 grid
 *   10-12  on a 3 x 4 grid (11 = the ring of 10 plus one pip between the middle rows)
 *   13-15  three rows of 4, plus a short row nearest the bar with 1, 2 or 3 pips set
 *          between the columns
 */

type Pt = readonly [number, number];

const C3 = [-0.37, 0, 0.37] as const;
const R3 = [0.26, 0.61, 0.96] as const;
const R4 = [0.23, 0.5, 0.78, 1.05] as const;
const C4 = [-0.41, -0.135, 0.14, 0.415] as const;
const R4W = [0.3, 0.56, 0.84, 1.12] as const;

const [L, M, R] = C3;
const g3 = (cols: readonly number[], rows: readonly number[]): Pt[] =>
  rows.flatMap((y) => cols.map((x) => [x, y] as Pt));
const wideRows = g3(C4, R4W.slice(1));

export const LAYOUTS: readonly (readonly Pt[])[] = [
  [],
  [[M, R3[1]]],
  [
    [L, R3[0]],
    [R, R3[2]],
  ],
  [
    [R, R3[0]],
    [M, R3[1]],
    [L, R3[2]],
  ],
  [
    [L, R3[0]],
    [R, R3[0]],
    [L, R3[2]],
    [R, R3[2]],
  ],
  [
    [L, R3[0]],
    [R, R3[0]],
    [M, R3[1]],
    [L, R3[2]],
    [R, R3[2]],
  ],
  g3([L, R], R3),
  [...g3([L, R], R3), [M, R3[1]]],
  g3(C3, R3).filter(([x, y]) => !(x === M && y === R3[1])),
  g3(C3, R3),
  g3(C3, R4).filter(([x, y]) => !(x === M && (y === R4[1] || y === R4[2]))),
  [
    ...g3(C3, R4).filter(([x, y]) => !(x === M && (y === R4[1] || y === R4[2]))),
    [M, (R4[1] + R4[2]) / 2],
  ],
  g3(C3, R4),
  [[0, R4W[0]], ...wideRows],
  [[-0.27, R4W[0]], [0.27, R4W[0]], ...wideRows],
  [[-0.275, R4W[0]], [0, R4W[0]], [0.275, R4W[0]], ...wideRows],
];

/**
 * A detected pip and its nearest template pip further apart than this (in bar
 * lengths, after fitting) do not match. Half the tightest spacing (13-15: 0.275).
 */
const MATCH_TOLERANCE = 0.11;
/** A suggested count's layout may leave at most this many pips unexplained. */
const SUGGEST_MAX_MISSES = 1;
/** The fitted scale may stretch the template by at most this factor either way. */
const MAX_STRETCH = 1.3;
/**
 * ...and slide it at most this far (bar lengths) on either axis. Measured offsets
 * in the photos stay under 0.08.
 */
const MAX_SHIFT = 0.12;
const FIT_ITERATIONS = 6;
/** Pairs further apart than this are left out of the fit. */
const FIT_OUTLIER_DISTANCE = 0.2;

export interface LayoutFit {
  /** Number whose layout was fitted. */
  count: number;
  /** Detected pips with no template pip nearby, plus template pips with no pip nearby. */
  misses: number;
  /** Mean distance of matched pairs, in bar lengths. */
  error: number;
}

/**
 * Fits layout `count` to points `pts` (half frame, bar lengths): scale and offset
 * on each axis, both mirrors, by alternating nearest-neighbour matching and least
 * squares. Returns the better mirror.
 */
export function fitLayout(pts: readonly Pt[], count: number): LayoutFit {
  const tpl = LAYOUTS[count];
  if (!tpl.length || !pts.length)
    return { count, misses: tpl.length + pts.length, error: 0 };
  let best: LayoutFit | null = null;
  for (const mirror of [1, -1]) {
    const T = tpl.map(([x, y]) => [mirror * x, y] as Pt);
    let sx = 1;
    let sy = 1;
    let tx = 0;
    let ty = 0;
    const place = ([x, y]: Pt): Pt => [sx * x + tx, sy * y + ty];
    for (let it = 0; it < FIT_ITERATIONS; it++) {
      // Each detected pip to its nearest placed template pip.
      const pairs = pts.map((p) => {
        let bi = 0;
        let bd = Infinity;
        T.forEach((t, i) => {
          const [qx, qy] = place(t);
          const d = Math.hypot(p[0] - qx, p[1] - qy);
          if (d < bd) {
            bd = d;
            bi = i;
          }
        });
        return [p, T[bi], bd, bi] as const;
      });
      // Fit only to close pairs, one per template pip (its nearest dot): a stray dot
      // from a neighbouring tile, or a speck, would otherwise drag the whole fit. The
      // bar already places the layout well, so this holds from the first pass.
      const nearest = new Map<number, (typeof pairs)[number]>();
      for (const pr of pairs) {
        const cur = nearest.get(pr[3]);
        if (!cur || pr[2] < cur[2]) nearest.set(pr[3], pr);
      }
      const close = [...nearest.values()].filter(([, , d]) => d < FIT_OUTLIER_DISTANCE);
      if (!close.length) break;
      const use = close;
      const fit = (a: number[], b: number[], s0: number): [number, number] => {
        const n = a.length;
        const ma = a.reduce((s, v) => s + v, 0) / n;
        const mb = b.reduce((s, v) => s + v, 0) / n;
        let num = 0;
        let den = 0;
        for (let i = 0; i < n; i++) {
          num += (a[i] - ma) * (b[i] - mb);
          den += (a[i] - ma) * (a[i] - ma);
        }
        // Too few distinct template positions on this axis to fix a scale: keep it.
        let s = den > 1e-4 ? num / den : s0;
        s = Math.min(MAX_STRETCH, Math.max(1 / MAX_STRETCH, s));
        // The bar fixes where the layout sits: only a small slide is allowed, or a
        // lone dot anywhere would "fit" a 1.
        const t = Math.min(MAX_SHIFT, Math.max(-MAX_SHIFT, mb - s * ma));
        return [s, t];
      };
      [sx, tx] = fit(
        use.map(([, t]) => t[0]),
        use.map(([p]) => p[0]),
        sx,
      );
      [sy, ty] = fit(
        use.map(([, t]) => t[1]),
        use.map(([p]) => p[1]),
        sy,
      );
    }
    const placed = T.map(place);
    let misses = 0;
    let err = 0;
    let matched = 0;
    for (const p of pts) {
      const d = Math.min(...placed.map((q) => Math.hypot(p[0] - q[0], p[1] - q[1])));
      if (d > MATCH_TOLERANCE) misses++;
      else {
        err += d;
        matched++;
      }
    }
    for (const q of placed) {
      const d = Math.min(...pts.map((p) => Math.hypot(p[0] - q[0], p[1] - q[1])));
      if (d > MATCH_TOLERANCE) misses++;
    }
    const f = { count, misses, error: matched ? err / matched : 0 };
    if (!best || f.misses < best.misses || (f.misses === best.misses && f.error < best.error))
      best = f;
  }
  return best!;
}

export interface HalfCheck {
  /** Pips counted on this half. */
  count: number;
  /** True when the pips sit where the layout for `count` puts them. */
  fits: boolean;
  /**
   * When it does not fit: the count whose layout explains the pips but for one
   * (one pip missed or one extra). Null when nothing is that close.
   */
  suggestion: number | null;
}

/** Checks one half's pips against the layout for their count. */
export function checkHalf(pts: readonly Pt[]): HalfCheck {
  const count = pts.length;
  if (count > 15) return { count, fits: false, suggestion: null };
  const own = fitLayout(pts, count);
  if (own.misses === 0) return { count, fits: true, suggestion: null };
  // Which layout explains these pips but for one? Only a neighbouring count can:
  // one pip missed, or one extra. When both do, "missed" wins: faint pips are lost
  // more often than specks are invented.
  let suggestion: number | null = null;
  let bestMisses = Math.min(own.misses, SUGGEST_MAX_MISSES + 1);
  for (const k of [count + 1, count - 1]) {
    if (k < 0 || k > 15) continue;
    const f = fitLayout(pts, k);
    if (f.misses < bestMisses) {
      bestMisses = f.misses;
      suggestion = k;
    }
  }
  return { count, fits: false, suggestion };
}
