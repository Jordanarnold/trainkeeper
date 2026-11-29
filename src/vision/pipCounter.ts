/**
 * Test images and their expected pip totals (in `test-images/`). The runner lives in
 * the vision workstream's scratchpad (`testAll.ts`, using pngjs / jpeg-js installed
 * there, never as project dependencies) and prints expected vs got for each:
 *
 *   crop1-4tiles-14-15-expect60.png   60   (0|14 1|14 0|15 1|15, touching, edge slivers)
 *   crop2-4tiles-threes-clipped-expect18.png   18   (faces clipped top and bottom)
 *   crop3-4tiles-13s-clipped-expect98.png      98   (packed pale pips, clipped)
 *   crop4-6tiles-low-expect12.png              12   (staircase, lots of bare wood)
 *   EveryDominoExample.jpg  — all 136 tiles in a triangle; row r holds tiles [c|r]
 *     for c = 0..r, so a tile's total is r + c. Blocks are cropped from it and
 *     upscaled 4x: rows1-2/cols0-1 = 8, rows3-5/cols0-2 = 45,
 *     rows8-10/cols3-5 = 117, rows13-15/cols0-2 = 135.
 *
 *   whiteset-11tiles-expect145.png   145   (the newer white set, 900 px wide: the
 *     size the app analyses a portrait photo at. Cropped from a screenshot of the
 *     camera preview. Exact from 600 to 900 px wide; at 1100+ a crevice at one tile
 *     corner can still add 1-2.)
 *
 * Last measured: all four crops exact; the EveryDomino blocks exact except
 * rows8-10 (114-115 of 117: two touching orange pips that still look round are
 * counted as one).
 */

/**
 * Domino pip counting — pure, DOM-free image analysis.
 *
 * Approach (ported from the `pip-counter.html` prototype, with three additions
 * marked NEW for Jordan's actual double-15 set: colour-coded pips, high counts
 * packed into tight 4x4-ish grids, and pale pips on a cream face):
 *
 *  0. Colour cast. The brightest pixels of a domino photo are tile faces, so each
 *     channel is scaled to make them neutral before anything else: a blue or warm
 *     white balance otherwise makes the faces too colourful to pass as white.
 *  1. Face mask. For every pixel compute brightness (max channel) and saturation.
 *     A domino face is pale, near-neutral AND smooth, so we compare each pixel to
 *     the local 5x5 mean brightness (via an integral image). Wood grain and table
 *     glare fail the smoothness test even when they are bright, which is what
 *     separates a tile from a shiny table.
 *  2. Connected components of that mask. Components that are large enough, not
 *     clipped by the frame, and genuinely white (mean brightness >= whiteThreshold)
 *     are treated as tile faces.
 *  3. Oriented rectangle per face via PCA of its pixels, so a tile photographed at
 *     an angle still gets a tight box and pips near its edge stay enclosed.
 *  4. Pip search inside each oriented rect: pixels notably darker than the face (or
 *     saturated) become blobs; one erosion step breaks thin bridges to the divider
 *     bar; blobs are kept when they are big enough, small enough, roughly square
 *     and reasonably filled (a disc fills ~0.785 of its bounding box).
 *     NEW (a): the darkness margin is 28 rather than 35, because gray (12), olive
 *     (13) and light-tan (15) pips sit only ~50-70 levels below a cream face. Only
 *     *darker* pixels qualify, so a glossy highlight (brighter than the face) still
 *     cannot become a pip, and the size-outlier filter in step 5 drops specks.
 *     NEW (b): merged blobs. On 10-15 pip halves the pips almost touch and threshold
 *     into one blob that fails the roundness tests. A failed blob whose area is ~k
 *     times a single pip's (k = 2..MAX_MERGED_PIPS), and which is still about one pip
 *     thick and no more elongated than a run of k pips, is counted as k pips, with k
 *     synthetic markers spread along its long axis (a 2x2-looking cluster gets a 2x2
 *     spread) so tap-to-correct still has something to hit. "A single pip's area" is
 *     measured from the nearest few accepted pips, not the whole image: a 3-pip half
 *     has far bigger pips than a 15-pip half, so a global average mis-scales both.
 *     NEW (d): before that area-ratio split, a failed blob is first reduced to its
     "core" (pixels about a quarter pip diameter from its edge, by distance
     transform). Thin parts (the divider bar, the neck between touching pips) vanish,
     and each remaining pip-deep core inside the face counts as a pip. This is what
     separates a pip from a divider bar it touches.
     NEW (e): also before that, a failed blob whose darkest pixels are far below the
     face is re-thresholded halfway down to them. The newer set's big dark pips are
     recessed and shade the face between them, so a whole grid thresholds as one
     blob; the shading drops out at the stricter threshold. Pieces must keep most of
     the blob's area, or a corner crevice's dark middle would become a pip.
     NEW (f): area-ratio splits are the one path that turns a shapeless dark patch
     into pips, so their pips must sit inside a face with its holes filled, and give
     way to any cleanly seen pip they overlap.
     Detections are then de-duplicated, because the margin in step 5 makes two
 *     touching tiles each find the pips sitting near their shared edge.
 *  5. Two passes. The first pass measures a median pip diameter; the second re-runs
 *     the search with a margin of 0.7 median diameters around each tile so pips that
 *     sit on the tile edge are reached. Finally pips far off the median size (glare
 *     specks, chips) are dropped.
 *  6. NEW (c): per-tile pip colour. The set is colour-coded by number (1 light blue,
 *     2 green, 3 red, ... 12 gray, 15 light tan), so each tile reports a
 *     saturation-weighted mean hue/saturation/brightness of its pip pixels, plus the
 *     same split into the two halves of the face (pips are assigned to a half by the
 *     sign of their coordinate along the face's long axis, i.e. which side of the
 *     divider bar they fall on). Nothing here cross-checks count against colour yet;
 *     this only exposes the data.
 *
 *  7. Dominoes from divider bars. Every tile has one near-black bar, which gives its
 *     centre, axes and size even where touching tiles merge into one white face
 *     (the gap between tiles is long and thin too, but shadowed table, not black).
 *     Pips go to the nearest tile's half, an undersized dot outside every tile is
 *     dropped, and each fully visible half is checked against the set's layout for
 *     its count (layouts.ts). A half that does not fit is reported, with the count
 *     whose layout fits but for one pip; the total is never changed here.
 *  8. Layout-first reading (layoutReader.ts). Each half found by its bar is read by
 *     asking which of the 16 standard layouts it looks like, rather than by counting
 *     blobs, and its blob pips are replaced by the reader's. Set-agnostic: pip size
 *     is searched per half and any contrast with the face counts, whatever colour.
 *     A half is flagged only when the call is genuinely close.
 *
 * The caller owns rendering and any hand corrections; this module only reports what
 * it found.
 */

import { checkHalf, type HalfCheck } from './layouts.ts';
import { readHalf, type HalfRead } from './layoutReader.ts';

export type { HalfCheck } from './layouts.ts';

export interface Pip {
  x: number;
  y: number;
  r: number;
  /** Index into the returned `tiles` array, or null for a hand-placed loose pip. */
  tile: number | null;
}

/** Saturation-weighted colour summary of a set of pip pixels. */
export interface HueStat {
  /** Mean hue in degrees, 0-360 (circular mean weighted by saturation). */
  hue: number;
  /** Mean saturation, 0-255. Low means neutral pips (the gray 12s). */
  sat: number;
  /** Mean brightness, 0-255. */
  value: number;
  /** Pixels sampled; 0 means no colour information. */
  samples: number;
}

export interface Tile {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  /** Colour of every pip on this face, or null when the face has no pips. */
  dominantHue: HueStat | null;
  /** Colour per half of the face (split across the divider bar); null per empty half. */
  halves: [HueStat | null, HueStat | null];
}

/** Anything shaped like an `ImageData` — lets the analysis run under Node in tests. */
export interface ImageDataLike {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface AnalyzeOptions {
  /** Minimum mean brightness (0-255) for a component to count as a tile face. */
  whiteThreshold: number;
  /**
   * Ignore `whiteThreshold` and derive it from the photo: a fraction of the
   * brightest face-shaped component. Use for the first pass on a new photo, then
   * let the user's slider override it.
   */
  autoWhite?: boolean;
  /** Collect per-blob verdicts in `AnalyzeResult.debug` (for threshold tuning). */
  debug?: boolean;
}

/** Why one thresholded blob did or did not become pips. Only with `debug`. */
export interface BlobDebug {
  tileIdx: number;
  x: number;
  y: number;
  area: number;
  d: number;
  aspect: number;
  fill: number;
  majorExtent: number;
  minorExtent: number;
  /** 'pip', 'merged:<k>', or 'rejected:<reason>'. */
  verdict: string;
}

/**
 * One physical domino, found from its divider bar. The bar gives the tile's centre,
 * its axes and its scale, which holds even where touching tiles merge into one face.
 */
export interface Domino {
  /** Centre of the divider bar (= centre of the tile). */
  cx: number;
  cy: number;
  /** Unit vector along the bar (across the tile). The long axis is (-uy, ux). */
  ux: number;
  uy: number;
  /** Length of the divider bar in pixels. */
  barLength: number;
  /**
   * Tile size unit in pixels: the median bar length of the photo (every tile is the
   * same size, and one bar can measure short). Extents are multiples of this.
   */
  scale: number;
  /** Indices into `pips` for each half: [side where v < 0, side where v > 0]. */
  halves: [number[], number[]];
  /**
   * Each half checked against the set's layout for its count; null for a half that
   * runs off the photo, whose pips cannot all be seen.
   */
  checks: [HalfCheck | null, HalfCheck | null];
  /**
   * Each half read by its layout (layoutReader.ts); null where the half runs off
   * the photo. A read half's pips in `pips` are the reader's, not blobs.
   */
  reads: [HalfRead | null, HalfRead | null];
}

export interface AnalyzeResult {
  pips: Pip[];
  tiles: Tile[];
  /** Tiles found by their divider bar; a tile whose bar was not found is absent. */
  dominoes: Domino[];
  /** Median pip diameter in pixels; used for hit-testing and overlay sizing. */
  medianD: number;
  /** The whiteness threshold actually used (differs from the input under `autoWhite`). */
  whiteThreshold: number;
  /** Present only when `opts.debug` is set; describes the final detection pass. */
  debug?: {
    blobs: BlobDebug[];
    singleArea: number;
    singleR: number;
    /** Per pixel: 0 not face-like, 1 face-like but not in a face, 2+i in face i. */
    faceMap: Uint8Array;
  };
}

interface Component {
  id: number;
  area: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  meanV: number;
}

interface OrientedRect {
  c: Component;
  mx: number;
  my: number;
  ux: number;
  uy: number;
  vx: number;
  vy: number;
  u0: number;
  u1: number;
  v0: number;
  v1: number;
}

/** A thresholded dark region inside a tile, before it is judged pip / merged / junk. */
interface Blob {
  tileIdx: number;
  /** Centroid, absolute image coordinates. */
  cx: number;
  cy: number;
  /** Eroded pixel area. */
  a: number;
  /** Bounding-box diameter (+2 undoes the erosion). */
  d: number;
  aspect: number;
  fill: number;
  /** Largest plausible pip diameter on this tile. */
  maxD: number;
  /** Major axis direction and the two PCA extents (full widths). */
  ux: number;
  uy: number;
  majorExtent: number;
  minorExtent: number;
  /** Absolute image indices (y * W + x) of the blob's eroded pixels. */
  px: Int32Array;
}

/** Pixel must be at least this pale to be considered part of a face. */
const FACE_MIN_V = 150;
/** ...and at most this saturated. */
const FACE_MAX_SAT = 72;
/** Local-mean radius and max deviation for the smoothness test. */
const TEX_RADIUS = 2;
const TEX_TOLERANCE = 7;
/** Minimum component area as a fraction of the whole image. */
const MIN_FACE_AREA_FRAC = 0.002;
/**
 * Maximum component area as a fraction of the whole image. Past this the "face" is
 * the photo itself (a white background, or a tile pressed against the lens).
 */
const MAX_FACE_AREA_FRAC = 0.85;
/** Auto "tile whiteness" as a fraction of the brightest candidate face. */
const AUTO_WHITE_FRACTION = 0.85;
/**
 * A pip pixel is this much darker than its face's mean brightness (prototype: 35;
 * lowered for the pale gray/olive/tan pips in the real set)...
 */
const PIP_DARKER_BY = 28;
/** ...or more saturated than this. */
const PIP_MAX_SAT = 80;
const MIN_PIP_AREA = 8;
/** A pip is never bigger than this fraction of a tile's side. */
const MAX_PIP_TILE_FRACTION = 0.4;
const MIN_PIP_ASPECT = 0.65;
const MAX_PIP_ASPECT = 1.55;
const MIN_PIP_FILL = 0.55;
/** How many nearby single pips calibrate one merged blob's expected pip size. */
const MERGE_CALIBRATION_NEIGHBOURS = 5;
/** Most pips one merged blob may be split into. */
const MAX_MERGED_PIPS = 4;
/** How far a merged blob's area may sit from an exact multiple of one pip. */
const MERGE_AREA_TOLERANCE = 0.35;
/** A merged cluster must still be between these many pip diameters thick. */
const MERGE_MIN_THICKNESS = 0.6;
/**
 * ...and no more elongated than this per pip: a run of k touching discs is about
 * 1.15k times as long as it is thick, while the divider bar is 7+ times as long as
 * it is thick, which is what keeps a bar from being "split" into pips.
 */
const MERGE_MAX_ELONGATION = 1.5;
const MERGE_MAX_THICKNESS = 2.2;
/** ...and no longer than this many pip diameters for its pip count. */
const MERGE_MAX_LENGTH_PER_PIP = 1.7;
/**
 * Core split (tried before the area-ratio split above). A blob that fails the
 * single-pip test is reduced to its "core": the pixels at least this many nearby pip
 * diameters from its edge. The divider bar and the neck between two touching pips
 * are thinner than twice that, so they vanish and each pip leaves one round core.
 * This is what handles a pip touching the divider bar, which the newer set (big
 * pips, long thin bar) does constantly: bar + pip used to be one blob that was
 * either dropped (losing the pip) or split along the bar (inventing 2-3 pips).
 */
const CORE_DEPTH_DIAMETERS = 0.28;
/** Only blobs up to this many single-pip areas are core-split (not table / rings). */
const CORE_MAX_AREA_RATIO = MAX_MERGED_PIPS + 3;
/** A core must hold at least this fraction of one pip's expected core area. */
const CORE_MIN_FRACTION = 0.3;
/**
 * ...and its deepest pixel must be at least this fraction of a pip radius from the
 * blob's edge. Measured: real pips touching a bar 0.96; the thickest old-set divider
 * bars (small pips, so the bar is relatively fat) 0.83 at most.
 */
const CORE_MIN_PEAK = 0.85;
/** A failed blob is re-thresholded when its darkest pixels are this many
 * PIP_DARKER_BY margins below the face (i.e. the pips are dark, not pale)... */
const RETHRESHOLD_MIN_DEPTH = 2.5;
/** ...where "darkest" is this percentile of the blob's brightness... */
const RETHRESHOLD_DARK_PERCENTILE = 0.2;
/** ...and pixels more saturated than this stay pip pixels (orange, yellow, red). */
const RETHRESHOLD_SAT = 110;
/** Cutoffs tried, as a fraction of the way from the blob's darkest pixels up to the face. */
const RETHRESHOLD_LEVELS = [0.5, 0.38, 0.26];
/** A lone re-thresholded pip must keep this fraction of the blob's area. */
const RETHRESHOLD_MIN_KEPT = 0.6;
/** A merged-split pip this many radii from a clean one is the same pip. */
const INFERRED_OVERLAP_RADII = 1.2;
/** Closing radius, in pip diameters, before a face's holes are filled. */
const FILL_CLOSE_DIAMETERS = 0.8;
/** Second-pass search margin, in median pip diameters. */
const EDGE_MARGIN_DIAMETERS = 0.7;
const MIN_SIZE_RATIO = 0.55;
const MAX_SIZE_RATIO = 1.7;
/**
 * Two detections closer than this many radii apart are the same physical pip. The
 * second pass searches a margin outside each face, so a pip close to where two tiles
 * touch is otherwise found once per tile.
 */
const DUPLICATE_RADII = 0.8;
/** Fraction of a pip's radius sampled when measuring its colour. */
const HUE_SAMPLE_RADIUS = 0.7;

/**
 * Default "tile whiteness". The prototype used 200; the reference photo of Jordan's
 * set (warm indoor light on a wood table) needs 185 or lower, and its dimmest tiles
 * need ~160, so the default sits lower and `WHITE_THRESHOLD_FLOOR` bounds the
 * automatic retry the UI does when a photo finds no faces at all.
 */
export const DEFAULT_WHITE_THRESHOLD = 180;
export const WHITE_THRESHOLD_FLOOR = 150;
export const WHITE_THRESHOLD_CEILING = 240;

/** Pixels at or above this brightness percentile set the white balance. */
const WB_BRIGHT_PERCENTILE = 0.98;
/** No channel is boosted by more than this (a strongly coloured scene is not a cast). */
const WB_MAX_GAIN = 1.6;

/**
 * Per-channel gains that make the brightest pixels neutral: their mean colour is
 * scaled up to its own strongest channel. Each gain is between 1 and WB_MAX_GAIN.
 */
function whiteBalanceGains(data: Uint8ClampedArray, N: number): [number, number, number] {
  const hist = new Uint32Array(256);
  for (let i = 0, j = 0; i < N; i++, j += 4)
    hist[Math.max(data[j], data[j + 1], data[j + 2])]++;
  let cut = 255;
  for (let acc = 0; cut > 0; cut--) {
    acc += hist[cut];
    if (acc >= (1 - WB_BRIGHT_PERCENTILE) * N) break;
  }
  let sr = 0;
  let sg = 0;
  let sb = 0;
  let n = 0;
  for (let i = 0, j = 0; i < N; i++, j += 4) {
    const r = data[j];
    const g = data[j + 1];
    const b = data[j + 2];
    if (Math.max(r, g, b) < cut || Math.max(r, g, b) >= 255) continue; // clipped glare says nothing
    sr += r;
    sg += g;
    sb += b;
    n++;
  }
  if (!n) return [1, 1, 1];
  const m = Math.max(sr, sg, sb);
  const gain = (c: number) => Math.min(WB_MAX_GAIN, Math.max(1, m / Math.max(1, c)));
  return [gain(sr), gain(sg), gain(sb)];
}

function median(values: number[]): number {
  const s = values.slice().sort((a, b) => a - b);
  return s[s.length >> 1];
}

export function analyzeImage(
  image: ImageDataLike,
  opts: AnalyzeOptions,
): AnalyzeResult {
  const W = image.width;
  const H = image.height;
  const N = W * H;
  if (N <= 0)
    return { pips: [], tiles: [], dominoes: [], medianD: 12, whiteThreshold: opts.whiteThreshold };

  const data = image.data;

  // ---- 0. Colour cast ----
  // Tile faces are white, but a camera's white balance can tint them (warm table,
  // blue window light), and a tinted face is too colourful to pass as one. The
  // brightest pixels of a domino photo are tile faces, so scale each channel to make
  // them neutral. A photo without a cast gets gains of about 1.
  const [gr, gg, gb] = whiteBalanceGains(data, N);

  // ---- 1. Per-pixel brightness (max channel) and saturation ----
  const V = new Uint8Array(N);
  const Sat = new Uint8Array(N);
  for (let i = 0, j = 0; i < N; i++, j += 4) {
    const r = Math.min(255, data[j] * gr);
    const g = Math.min(255, data[j + 1] * gg);
    const b = Math.min(255, data[j + 2] * gb);
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    V[i] = mx;
    Sat[i] = mx ? Math.round((255 * (mx - mn)) / mx) : 0;
  }

  // ---- Integral image of brightness, for the local 5x5 mean ----
  const S = new Float64Array((W + 1) * (H + 1));
  for (let y = 1; y <= H; y++) {
    let row = 0;
    for (let x = 1; x <= W; x++) {
      row += V[(y - 1) * W + (x - 1)];
      S[y * (W + 1) + x] = S[(y - 1) * (W + 1) + x] + row;
    }
  }

  const face = new Uint8Array(N);
  for (let y = 0; y < H; y++) {
    const y0 = Math.max(0, y - TEX_RADIUS);
    const y1 = Math.min(H, y + TEX_RADIUS + 1);
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (V[i] <= FACE_MIN_V || Sat[i] >= FACE_MAX_SAT) continue; // pale and near-neutral
      const x0 = Math.max(0, x - TEX_RADIUS);
      const x1 = Math.min(W, x + TEX_RADIUS + 1);
      const mean =
        (S[y1 * (W + 1) + x1] -
          S[y0 * (W + 1) + x1] -
          S[y1 * (W + 1) + x0] +
          S[y0 * (W + 1) + x0]) /
        ((y1 - y0) * (x1 - x0));
      if (Math.abs(V[i] - mean) < TEX_TOLERANCE) face[i] = 1; // and smooth
    }
  }

  // ---- 2. Connected components of the face mask ----
  const label = new Int32Array(N);
  const stack = new Int32Array(N);
  const comps: Component[] = [];
  for (let start = 0; start < N; start++) {
    if (!face[start] || label[start]) continue;
    const id = comps.length + 1;
    let sp = 0;
    stack[sp++] = start;
    label[start] = id;
    let area = 0;
    let minX = W;
    let maxX = -1;
    let minY = H;
    let maxY = -1;
    let sv = 0;
    while (sp) {
      const p = stack[--sp];
      const x = p % W;
      const y = (p - x) / W;
      area++;
      sv += V[p];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (x > 0 && face[p - 1] && !label[p - 1]) {
        label[p - 1] = id;
        stack[sp++] = p - 1;
      }
      if (x < W - 1 && face[p + 1] && !label[p + 1]) {
        label[p + 1] = id;
        stack[sp++] = p + 1;
      }
      if (y > 0 && face[p - W] && !label[p - W]) {
        label[p - W] = id;
        stack[sp++] = p - W;
      }
      if (y < H - 1 && face[p + W] && !label[p + W]) {
        label[p + W] = id;
        stack[sp++] = p + W;
      }
    }
    comps.push({ id, area, minX, maxX, minY, maxY, meanV: sv / area });
  }

  // Components that are shaped like tile faces: big enough, and not the whole frame.
  // The prototype threw away anything touching the frame at all, but people do
  // photograph a hand with tiles running off the edge, so clipped faces are kept.
  // The only frame-based rejection left is a component that swallows the photo: that
  // is a white background (or a tile against the lens), where there is no table left
  // to tell tile from backdrop. Reaching all four edges is NOT by itself a rejection:
  // a tight hand of tiles pushed together does exactly that, and those photos must
  // still count.
  const candidates = comps.filter(
    (c) => c.area >= MIN_FACE_AREA_FRAC * N && c.area <= MAX_FACE_AREA_FRAC * N,
  );

  // "Tile whiteness": either the caller's number, or derived from the brightest
  // candidate, which is what makes one setting work in warm light and in cold.
  const WHITE = opts.autoWhite
    ? Math.min(
        WHITE_THRESHOLD_CEILING,
        Math.max(
          WHITE_THRESHOLD_FLOOR,
          Math.round(
            AUTO_WHITE_FRACTION * candidates.reduce((mx, c) => Math.max(mx, c.meanV), 0),
          ),
        ),
      )
    : opts.whiteThreshold;

  const faces = candidates.filter((c) => c.meanV >= WHITE);
  const buildFaceMap = (): Uint8Array => {
    const faceIdx = new Map(faces.map((c, i) => [c.id, i]));
    const m = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      if (!face[i]) continue;
      const fi = faceIdx.get(label[i]);
      m[i] = fi === undefined ? 1 : Math.min(255, 2 + fi);
    }
    return m;
  };

  // ---- 3. Oriented rectangle per face (PCA of its pixels) ----
  const rects: OrientedRect[] = faces.map((c) => {
    let n = 0;
    let sx = 0;
    let sy = 0;
    for (let y = c.minY; y <= c.maxY; y++)
      for (let x = c.minX; x <= c.maxX; x++)
        if (label[y * W + x] === c.id) {
          n++;
          sx += x;
          sy += y;
        }
    const mx = sx / n;
    const my = sy / n;
    let sxx = 0;
    let syy = 0;
    let sxy = 0;
    for (let y = c.minY; y <= c.maxY; y++)
      for (let x = c.minX; x <= c.maxX; x++)
        if (label[y * W + x] === c.id) {
          const dx = x - mx;
          const dy = y - my;
          sxx += dx * dx;
          syy += dy * dy;
          sxy += dx * dy;
        }
    const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    const ux = Math.cos(th);
    const uy = Math.sin(th);
    const vx = -uy;
    const vy = ux;
    let u0 = Infinity;
    let u1 = -Infinity;
    let v0 = Infinity;
    let v1 = -Infinity;
    for (let y = c.minY; y <= c.maxY; y++)
      for (let x = c.minX; x <= c.maxX; x++)
        if (label[y * W + x] === c.id) {
          const dx = x - mx;
          const dy = y - my;
          const pu = dx * ux + dy * uy;
          const pv = dx * vx + dy * vy;
          if (pu < u0) u0 = pu;
          if (pu > u1) u1 = pu;
          if (pv < v0) v0 = pv;
          if (pv > v1) v1 = pv;
        }
    return { c, mx, my, ux, uy, vx, vy, u0, u1, v0, v1 };
  });

  // ---- 4a. Collect dark blobs inside each oriented rect ----
  // Every tile in one photo is the same physical size, so the biggest face found is
  // the best estimate of a whole tile. Sizing the "a pip cannot be bigger than this"
  // cap off each face's own area would starve a face that is clipped by the frame or
  // split in two by the divider bar, and its pips would be thrown away.
  const refArea = faces.reduce((mx, c) => Math.max(mx, c.area), 0);
  const maxD = MAX_PIP_TILE_FRACTION * Math.sqrt(refArea);

  /**
   * Erodes a pip mask once (0 = pip pixel) and turns its connected regions into
   * blobs. The grid covers image pixels [bx0, bx0 + bw) x [by0, by0 + bh).
   */
  const extractBlobs = (
    grid: Uint8Array,
    bw: number,
    bh: number,
    bx0: number,
    by0: number,
    tileIdx: number,
    blobs: Blob[],
  ): void => {
    // One step of erosion breaks thin bridges between a pip and the divider bar.
    const er = new Uint8Array(bw * bh).fill(1);
    for (let y = 1; y < bh - 1; y++)
      for (let x = 1; x < bw - 1; x++) {
        const q = y * bw + x;
        if (grid[q]) continue;
        if (
          !grid[q - 1] &&
          !grid[q + 1] &&
          !grid[q - bw] &&
          !grid[q + bw] &&
          !grid[q - bw - 1] &&
          !grid[q - bw + 1] &&
          !grid[q + bw - 1] &&
          !grid[q + bw + 1]
        )
          er[q] = 0;
      }
    const st = new Int32Array(bw * bh);
    for (let q0 = 0; q0 < bw * bh; q0++) {
      if (er[q0] !== 0) continue;
      er[q0] = 3;
      let sp = 0;
      st[sp++] = q0;
      let a = 0;
      let hx0 = bw;
      let hx1 = -1;
      let hy0 = bh;
      let hy1 = -1;
      let sx = 0;
      let sy = 0;
      let sxx = 0;
      let syy = 0;
      let sxy = 0;
      const px: number[] = [];
      while (sp) {
        const q = st[--sp];
        const x = q % bw;
        const y = (q - x) / bw;
        px.push((by0 + y) * W + bx0 + x);
        a++;
        sx += x;
        sy += y;
        sxx += x * x;
        syy += y * y;
        sxy += x * y;
        if (x < hx0) hx0 = x;
        if (x > hx1) hx1 = x;
        if (y < hy0) hy0 = y;
        if (y > hy1) hy1 = y;
        if (x > 0 && er[q - 1] === 0) {
          er[q - 1] = 3;
          st[sp++] = q - 1;
        }
        if (x < bw - 1 && er[q + 1] === 0) {
          er[q + 1] = 3;
          st[sp++] = q + 1;
        }
        if (y > 0 && er[q - bw] === 0) {
          er[q - bw] = 3;
          st[sp++] = q - bw;
        }
        if (y < bh - 1 && er[q + bw] === 0) {
          er[q + bw] = 3;
          st[sp++] = q + bw;
        }
      }
      if (a < MIN_PIP_AREA) continue;
      const w2 = hx1 - hx0 + 1;
      const h2 = hy1 - hy0 + 1;
      const cx = sx / a;
      const cy = sy / a;
      // Central second moments -> principal axis and the two extents.
      const cxx = sxx / a - cx * cx;
      const cyy = syy / a - cy * cy;
      const cxy = sxy / a - cx * cy;
      const th = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
      const ux = Math.cos(th);
      const uy = Math.sin(th);
      const varU = cxx * ux * ux + 2 * cxy * ux * uy + cyy * uy * uy;
      const varV = cxx * uy * uy - 2 * cxy * ux * uy + cyy * ux * ux;
      blobs.push({
        tileIdx,
        cx: bx0 + cx,
        cy: by0 + cy,
        a,
        d: Math.max(w2, h2) + 2, // +2 undoes the erosion
        aspect: w2 / h2,
        fill: a / (w2 * h2),
        maxD,
        ux,
        uy,
        // Full extent of a uniform distribution with this variance.
        majorExtent: 2 * Math.sqrt(Math.max(0, 3 * varU)),
        minorExtent: 2 * Math.sqrt(Math.max(0, 3 * varV)),
        px: Int32Array.from(px),
      });
    }
  };

  const collectBlobs = (margin: number): Blob[] => {
    const blobs: Blob[] = [];
    rects.forEach((R, tileIdx) => {
      const c = R.c;
      const m = Math.ceil(margin);
      const bx0 = Math.max(0, c.minX - m);
      const by0 = Math.max(0, c.minY - m);
      const bx1 = Math.min(W - 1, c.maxX + m);
      const by1 = Math.min(H - 1, c.maxY + m);
      const bw = bx1 - bx0 + 1;
      const bh = by1 - by0 + 1;
      if (bw <= 0 || bh <= 0) return;
      // grid: 0 = pip-coloured pixel inside the tile rectangle, 1 = everything else
      const grid = new Uint8Array(bw * bh).fill(1);
      for (let y = 0; y < bh; y++)
        for (let x = 0; x < bw; x++) {
          const gx = bx0 + x;
          const gy = by0 + y;
          const dx = gx - R.mx;
          const dy = gy - R.my;
          const pu = dx * R.ux + dy * R.uy;
          const pv = dx * R.vx + dy * R.vy;
          if (
            pu < R.u0 - margin ||
            pu > R.u1 + margin ||
            pv < R.v0 - margin ||
            pv > R.v1 + margin
          )
            continue;
          const gi = gy * W + gx;
          if (c.meanV - V[gi] > PIP_DARKER_BY || Sat[gi] > PIP_MAX_SAT)
            grid[y * bw + x] = 0;
        }
      extractBlobs(grid, bw, bh, bx0, by0, tileIdx, blobs);
    });
    return blobs;
  };

  // ---- 4b. Blobs -> pips, splitting merged clusters ----
  let debugBlobs: BlobDebug[] = [];
  let debugSingleArea = 0;
  let debugSingleR = 0;
  const note = (b: Blob, verdict: string): void => {
    if (!opts.debug) return;
    debugBlobs.push({
      tileIdx: b.tileIdx,
      x: b.cx,
      y: b.cy,
      area: b.a,
      d: b.d,
      aspect: b.aspect,
      fill: b.fill,
      majorExtent: b.majorExtent,
      minorExtent: b.minorExtent,
      verdict,
    });
  };
  const isSinglePip = (b: Blob): boolean =>
    b.d <= b.maxD &&
    b.aspect >= MIN_PIP_ASPECT &&
    b.aspect <= MAX_PIP_ASPECT && // rejects the divider bar
    b.fill >= MIN_PIP_FILL; // circle ~ 0.785

  /**
   * Re-thresholds one failed blob between its face and its own darkest pixels. Big dark pips (purple, black) are recessed and shade the face
   * between them, and that shading is darker than the fixed PIP_DARKER_BY margin, so
   * a whole grid of them thresholds into one blob. Halfway down to the pips' own
   * darkness the shading drops out and the pips come apart. Strongly coloured
   * pixels are kept regardless, so bright orange / yellow pips survive. Returns null
   * when the blob is not much darker than the margin (pale pips: nothing to gain).
   */
  const rethreshold = (b: Blob): Blob[] | null => {
    const faceV = rects[b.tileIdx].c.meanV;
    const vals = Array.from(b.px, (i) => V[i]).sort((p, q) => p - q);
    const darkV = vals[Math.floor(vals.length * RETHRESHOLD_DARK_PERCENTILE)];
    if (faceV - darkV < RETHRESHOLD_MIN_DEPTH * PIP_DARKER_BY) return null;
    let x0 = W;
    let y0 = H;
    let x1 = -1;
    let y1 = -1;
    for (const i of b.px) {
      const x = i % W;
      const y = (i - x) / W;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    // The blob's pixels are eroded; grow the box by 2 so the new mask can use the
    // original pip pixels again (and keep a 1px border of background).
    x0 = Math.max(0, x0 - 2);
    y0 = Math.max(0, y0 - 2);
    x1 = Math.min(W - 1, x1 + 2);
    y1 = Math.min(H - 1, y1 + 2);
    const bw = x1 - x0 + 1;
    const bh = y1 - y0 + 1;
    const inBlob = new Uint8Array(bw * bh);
    for (const i of b.px) {
      const x = i % W;
      const y = (i - x) / W;
      inBlob[(y - y0) * bw + (x - x0)] = 1;
    }
    // The blob before erosion: within one pixel of its (eroded) pixels.
    const near = new Uint8Array(bw * bh);
    for (let y = 1; y < bh - 1; y++)
      for (let x = 1; x < bw - 1; x++) {
        const q = y * bw + x;
        near[q] =
          inBlob[q] |
          inBlob[q - 1] |
          inBlob[q + 1] |
          inBlob[q - bw] |
          inBlob[q + bw] |
          inBlob[q - bw - 1] |
          inBlob[q - bw + 1] |
          inBlob[q + bw - 1] |
          inBlob[q + bw + 1];
      }
    const R = rects[b.tileIdx];
    const insideFace = (p: Blob): boolean => {
      const pu = (p.cx - R.mx) * R.ux + (p.cy - R.my) * R.uy;
      const pv = (p.cx - R.mx) * R.vx + (p.cy - R.my) * R.vy;
      return pu >= R.u0 && pu <= R.u1 && pv >= R.v0 && pv <= R.v1;
    };

    // Try a few cutoffs, from halfway down to the pips' darkness to closer to it.
    // Dark pips come apart at the first; pale gray pips on a small photo sit barely
    // below their shaded gaps and need a stricter one. Keep the cutoff that yields
    // the most clean pips inside the face (the search margin is bare table).
    let best: Blob[] | null = null;
    let bestScore = 0;
    let bestKept = 0;
    const grid = new Uint8Array(bw * bh);
    for (const f of RETHRESHOLD_LEVELS) {
      const T = darkV + f * (faceV - darkV);
      grid.fill(1);
      for (let q = 0; q < bw * bh; q++) {
        if (!near[q]) continue;
        const gi = (y0 + ((q / bw) | 0)) * W + x0 + (q % bw);
        if (V[gi] < T || Sat[gi] > RETHRESHOLD_SAT) grid[q] = 0;
      }
      const parts: Blob[] = [];
      extractBlobs(grid, bw, bh, x0, y0, b.tileIdx, parts);
      const score = parts.filter((p) => isSinglePip(p) && insideFace(p)).length;
      if (score > bestScore) {
        best = parts;
        bestScore = score;
        bestKept = parts.reduce((t, p) => t + p.a, 0) / b.a;
      }
    }
    if (!best) return null;
    // A lone piece must keep most of the blob. Real pips do (measured 0.62+,
    // including a pip touching the divider bar). The dark crevice where four tile
    // corners meet is an X of gap lines with a darker diamond in the middle, and only
    // that diamond survives (0.2-0.5): it would otherwise become a pip. Several
    // round pieces are a grid of pips, whatever share of the blob they keep.
    if (bestScore === 1 && bestKept < RETHRESHOLD_MIN_KEPT) return null;
    // Round pieces out in the search margin are table, not pips.
    return best.filter((p) => !isSinglePip(p) || insideFace(p));
  };

  /**
   * Pips placed by splitting a merged blob by its area. Only these face the
   * enclosure test in step 5: it is the one path that turns a shapeless dark patch
   * (a crevice between tile corners, wood grain) into pips. Round pips are trusted,
   * because on packed tiles the face between pips is too broken up to prove anything.
   */
  const inferred = new WeakSet<Pip>();
  /** Non-pip blobs of the latest pass, before and after re-thresholding: bar candidates. */
  let lastRest: Blob[] = [];
  const findPips = (margin: number): Pip[] => {
    const blobs = collectBlobs(margin);
    debugBlobs = [];
    lastRest = [];
    const barCandidates: Blob[] = [];
    const single: Blob[] = [];
    const rest: Blob[] = [];
    for (const b of blobs) {
      if (isSinglePip(b)) {
        single.push(b);
        continue;
      }
      const parts = rethreshold(b);
      if (!parts) {
        rest.push(b);
        continue;
      }
      note(b, `rethreshold:${parts.length}`);
      // The blob itself stays a bar candidate: a divider bar's darkness varies along
      // its length, so re-thresholding can chop it into a stub and specks.
      barCandidates.push(b);
      for (const p of parts) (isSinglePip(p) ? single : rest).push(p);
    }
    lastRest = barCandidates.concat(rest);
    const out: Pip[] = single.map((b) => ({
      x: b.cx,
      y: b.cy,
      r: b.d / 2,
      tile: b.tileIdx,
    }));
    const pushInferred = (p: Pip): void => {
      inferred.add(p);
      out.push(p);
    };
    for (const b of single) note(b, 'pip');
    if (!single.length) {
      for (const b of rest) note(b, 'rejected:no-calibration');
      return out; // nothing to calibrate a merged blob against
    }

    debugSingleArea = median(single.map((b) => b.a));
    debugSingleR = median(single.map((b) => b.d / 2));

    // Pip size varies a lot within one photo — a 3-pip half has much bigger pips
    // than a 15-pip half — so calibrate each merged candidate against the single
    // pips nearest to it rather than against the whole image.
    const nearestSingles = (b: Blob): Blob[] =>
      single
        .slice()
        .sort(
          (p, q) =>
            Math.hypot(p.cx - b.cx, p.cy - b.cy) - Math.hypot(q.cx - b.cx, q.cy - b.cy),
        )
        .slice(0, MERGE_CALIBRATION_NEIGHBOURS);

    for (const b of rest) {
      const near = nearestSingles(b);
      const singleArea = median(near.map((n) => n.a));
      const singleR = median(near.map((n) => n.d / 2));
      const singleD = singleR * 2;
      const ratio = b.a / singleArea;
      if (ratio <= CORE_MAX_AREA_RATIO) {
        const R = rects[b.tileIdx];
        const cores = coreSplit(b, singleD, W);
        // Only inside the face itself: the divider bar is always there, while the
        // search margin outside the face is bare table, whose grain can leave cores.
        const insideFace = (p: { x: number; y: number }): boolean => {
          const pu = (p.x - R.mx) * R.ux + (p.y - R.my) * R.uy;
          const pv = (p.x - R.mx) * R.vx + (p.y - R.my) * R.vy;
          return pu >= R.u0 && pu <= R.u1 && pv >= R.v0 && pv <= R.v1;
        };
        if (cores && cores.every(insideFace)) {
          note(b, `cores:${cores.length}`);
          for (const p of cores) out.push({ x: p.x, y: p.y, r: singleR, tile: b.tileIdx });
          continue;
        }
      }
      const k = Math.round(ratio);
      if (k < 2 || k > MAX_MERGED_PIPS) {
        note(b, `rejected:k=${k}(ratio ${ratio.toFixed(2)})`);
        continue;
      }
      if (Math.abs(ratio - k) > MERGE_AREA_TOLERANCE) {
        note(b, `rejected:area-off(ratio ${ratio.toFixed(2)})`);
        continue;
      }
      // A run of touching pips is still about one pip thick and no longer than k
      // pips; this is what keeps the divider bar and the tan ring around a tile out.
      if (
        b.minorExtent < MERGE_MIN_THICKNESS * singleD ||
        b.minorExtent > MERGE_MAX_THICKNESS * singleD
      ) {
        note(b, `rejected:thickness(${(b.minorExtent / singleD).toFixed(2)} pips)`);
        continue;
      }
      if (b.majorExtent > k * MERGE_MAX_LENGTH_PER_PIP * singleD) {
        note(b, `rejected:too-long(${(b.majorExtent / singleD).toFixed(2)} pips for k=${k})`);
        continue;
      }
      if (b.majorExtent > k * MERGE_MAX_ELONGATION * b.minorExtent) {
        note(
          b,
          `rejected:too-thin(${(b.majorExtent / Math.max(1, b.minorExtent)).toFixed(1)}:1 for k=${k})`,
        );
        continue;
      }
      if (b.d > b.maxD * 1.8) {
        note(b, 'rejected:bigger-than-tile');
        continue;
      }
      note(b, `merged:${k}`);

      const vx = -b.uy;
      const vy = b.ux;
      if (k === 4 && b.majorExtent < 1.4 * b.minorExtent) {
        // Looks like a 2x2 clump rather than a line: spread on both axes.
        for (const su of [-0.25, 0.25])
          for (const sv of [-0.25, 0.25])
            pushInferred({
              x: b.cx + su * b.majorExtent * b.ux + sv * b.minorExtent * vx,
              y: b.cy + su * b.majorExtent * b.uy + sv * b.minorExtent * vy,
              r: singleR,
              tile: b.tileIdx,
            });
      } else {
        const len = Math.max(b.majorExtent, singleD * k * 0.8);
        for (let i = 0; i < k; i++) {
          const t = (-0.5 + (2 * i + 1) / (2 * k)) * len;
          pushInferred({
            x: b.cx + t * b.ux,
            y: b.cy + t * b.uy,
            r: singleR,
            tile: b.tileIdx,
          });
        }
      }
    }
    return dedupe(out);
  };

  // ---- 5. Two passes, then the size-outlier filter ----
  const tiles: Tile[] = faces.map((c) => ({
    minX: c.minX,
    minY: c.minY,
    maxX: c.maxX,
    maxY: c.maxY,
    dominantHue: null,
    halves: [null, null] as [HueStat | null, HueStat | null],
  }));

  let pips = findPips(0);
  if (pips.length >= 3) {
    const md = median(pips.map((p) => p.r * 2));
    const grow = md * EDGE_MARGIN_DIAMETERS;
    pips = findPips(grow); // second pass reaches pips on the tile edge
    for (const t of tiles) {
      t.minX = Math.max(0, t.minX - grow);
      t.minY = Math.max(0, t.minY - grow);
      t.maxX = Math.min(W - 1, t.maxX + grow);
      t.maxY = Math.min(H - 1, t.maxY + grow);
    }
  }

  // A pip is a hole printed in a face. A dark gap where tile corners meet, or a knot
  // in the table inside a search box that a merged pair of tiles has stretched over
  // bare wood, lies outside every face instead. Merged-split pips must have their centre
  // inside a face once its holes are filled (after a small closing, so a pip that
  // breaks the face's outline at the tile edge still counts as enclosed).
  // Pips guessed from a merged blob are spread evenly along it, so where an
  // overlapping search box (a neighbouring tile's margin) saw the same pips cleanly
  // they do not line up closely enough for dedupe(). The clean sighting wins.
  {
    const seen = pips.filter((p) => !inferred.has(p));
    pips = pips.filter(
      (p) =>
        !inferred.has(p) ||
        !seen.some(
          (q) => Math.hypot(p.x - q.x, p.y - q.y) < INFERRED_OVERLAP_RADII * Math.max(p.r, q.r),
        ),
    );
  }
  const filled = pips.length
    ? filledFaces(faces, label, W, H, Math.round(medianOf(pips) * FILL_CLOSE_DIAMETERS))
    : new Uint8Array(N);
  if (pips.length) {
    pips = pips.filter((p) => {
      if (!inferred.has(p)) return true;
      const x = Math.min(W - 1, Math.max(0, Math.round(p.x)));
      const y = Math.min(H - 1, Math.max(0, Math.round(p.y)));
      return filled[y * W + x] === 1;
    });
  }

  // Pips across the photo are about one size; drop outliers (glare specks, chips).
  let medianD = 12;
  if (pips.length >= 3) {
    medianD = median(pips.map((p) => p.r * 2));
    pips = pips.filter(
      (p) => p.r * 2 > medianD * MIN_SIZE_RATIO && p.r * 2 < medianD * MAX_SIZE_RATIO,
    );
  } else if (pips.length) {
    medianD = pips[0].r * 2;
  }

  // ---- 6a. Dominoes from divider bars ----
  // A divider bar is printed black; the gap between two touching tiles is long and
  // thin too, but it is shadowed table, half as bright as the face (measured: bars at
  // most 0.2 of their face's brightness, gaps 0.5).
  const isDarkAsBar = (b: Blob): boolean => {
    let sv = 0;
    for (const i of b.px) sv += V[i];
    return sv / b.px.length < BAR_MAX_BRIGHTNESS * rects[b.tileIdx].c.meanV;
  };
  let dominoes = findDominoes(lastRest, pips, medianD, isDarkAsBar, W, H);

  // A dot beside a domino is not a pip. Drop an undersized pip that lies in no
  // domino, on a face where a bar was found. Normal-sized pips outside every domino
  // stay: they belong to a tile whose bar was missed (often one merged into the same
  // face as a tile whose bar was found), and there the dominoes vouch for nothing.
  if (dominoes.length) {
    const inDomino = new Uint8Array(pips.length);
    for (const d of dominoes) for (const h of d.halves) for (const i of h) inDomino[i] = 1;
    const faceHasBar = rects.map((R) =>
      dominoes.some((d) => {
        const pu = (d.cx - R.mx) * R.ux + (d.cy - R.my) * R.uy;
        const pv = (d.cx - R.mx) * R.vx + (d.cy - R.my) * R.vy;
        return pu >= R.u0 && pu <= R.u1 && pv >= R.v0 && pv <= R.v1;
      }),
    );
    // The bars give the tile size: a "face" much smaller than a tile, with no bar,
    // is a bright patch of table (glare, a pale knot), not a tile.
    const tileArea = 4 * TILE_OUTLINE_WIDTH_BARS * TILE_OUTLINE_LENGTH_BARS * dominoes[0].scale ** 2;
    const tooSmall = faces.map((c, i) => !faceHasBar[i] && c.area < FACE_MIN_TILE_SHARE * tileArea);
    const kept = pips.filter(
      (p, i) =>
        inDomino[i] ||
        p.tile == null ||
        (!faceHasBar[p.tile] && !tooSmall[p.tile]) ||
        (faceHasBar[p.tile] && p.r * 2 >= STRAY_MAX_SIZE_RATIO * medianD),
    );
    if (kept.length !== pips.length) {
      pips = kept;
      dominoes = findDominoes(lastRest, pips, medianD, isDarkAsBar, W, H);
    }
  }

  // ---- 6b. Read each half by its layout ----
  // Counting blobs fails where pips fuse, fade or have specks beside them; asking
  // which of the 16 layouts the half looks like does not (measured: every half it
  // read in 55 photo variants was right). A read half's blob pips are replaced by
  // the reader's, so rings, totals and tap-to-correct all follow the read.
  if (dominoes.length) {
    const replaced = new Uint8Array(pips.length);
    const added: Pip[] = [];
    const reads = dominoes.map((d) => {
      // New pips belong to the face that holds this tile's centre.
      const face = rects.findIndex((R) => {
        const pu = (d.cx - R.mx) * R.ux + (d.cy - R.my) * R.uy;
        const pv = (d.cx - R.mx) * R.vx + (d.cy - R.my) * R.vy;
        return pu >= R.u0 && pu <= R.u1 && pv >= R.v0 && pv <= R.v1;
      });
      return ([0, 1] as const).map((side) => {
        const r = readHalf(V, Sat, W, H, d, side);
        if (!r) return null;
        for (const i of d.halves[side]) replaced[i] = 1;
        for (const q of r.pips) added.push({ x: q.x, y: q.y, r: q.r, tile: face >= 0 ? face : null });
        return r;
      }) as [HalfRead | null, HalfRead | null];
    });
    pips = pips.filter((_, i) => !replaced[i]).concat(added);
    dominoes = assignToDominoes(
      dominoes.map((d, i) => ({ ...d, reads: reads[i] })),
      pips,
      W,
      H,
    );
  }

  // ---- 6. Per-tile (and per-half) pip colour ----
  measureTileColours(tiles, pips, rects, faces, data, V, Sat, W, H);

  if (opts.debug) {
    return {
      pips,
      tiles,
      dominoes,
      medianD,
      whiteThreshold: WHITE,
      debug: {
        blobs: debugBlobs,
        singleArea: debugSingleArea,
        singleR: debugSingleR,
        faceMap: buildFaceMap(),
      },
    };
  }
  return { pips, tiles, dominoes, medianD, whiteThreshold: WHITE };
}

/**
 * Once bars give the tile size, a face without a bar under this share of a tile's
 * area is a bright patch of table, and its "pips" are dropped. Measured: a patch of
 * glare on the table 0.10 of a tile; the smallest real piece of a tile whose bar was
 * missed (a darkened photo splits its face) 0.22.
 */
const FACE_MIN_TILE_SHARE = 0.15;
/**
 * A pip outside every domino and smaller than this fraction of the median is a stray.
 * Measured: real pips left outside every domino (their bar was missed) 0.9+; a
 * speck beside a tile 0.75.
 */
const STRAY_MAX_SIZE_RATIO = 0.8;
/** Pixels within this many radii of a found pip are not part of a bar. */
const BAR_PIP_CLEARANCE_RADII = 1.25;

/**
 * The blob with the pixels of any pip on it removed, re-measured (centroid, axis,
 * extents). Returns the blob itself when no pip touches it, and null when nothing
 * is left.
 */
function withoutPips(b: Blob, pips: readonly Pip[], W: number): Blob | null {
  const near = pips.filter(
    (p) =>
      Math.hypot(p.x - b.cx, p.y - b.cy) <
      b.majorExtent / 2 + BAR_PIP_CLEARANCE_RADII * p.r + 2,
  );
  if (!near.length) return b;
  const kept: number[] = [];
  for (const i of b.px) {
    const x = i % W;
    const y = (i - x) / W;
    if (!near.some((p) => Math.hypot(x - p.x, y - p.y) < BAR_PIP_CLEARANCE_RADII * p.r)) kept.push(i);
  }
  if (kept.length < MIN_PIP_AREA) return null;
  if (kept.length === b.px.length) return b;
  let sx = 0;
  let sy = 0;
  for (const i of kept) {
    const x = i % W;
    sx += x;
    sy += (i - x) / W;
  }
  const n = kept.length;
  const cx = sx / n;
  const cy = sy / n;
  let cxx = 0;
  let cyy = 0;
  let cxy = 0;
  for (const i of kept) {
    const x = i % W;
    const dx = x - cx;
    const dy = (i - x) / W - cy;
    cxx += dx * dx;
    cyy += dy * dy;
    cxy += dx * dy;
  }
  cxx /= n;
  cyy /= n;
  cxy /= n;
  const th = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
  const ux = Math.cos(th);
  const uy = Math.sin(th);
  const varU = cxx * ux * ux + 2 * cxy * ux * uy + cyy * uy * uy;
  const varV = cxx * uy * uy - 2 * cxy * ux * uy + cyy * ux * ux;
  return {
    ...b,
    cx,
    cy,
    a: n,
    ux,
    uy,
    majorExtent: 2 * Math.sqrt(Math.max(0, 3 * varU)),
    minorExtent: 2 * Math.sqrt(Math.max(0, 3 * varV)),
    px: Int32Array.from(kept),
  };
}

/** A divider bar is this many pip diameters long at least... */
const BAR_MIN_LENGTH_DIAMETERS = 2.5;
/** ...at most this thick... */
const BAR_MAX_THICKNESS_DIAMETERS = 0.7;
/** ...at least this many times as long as it is thick... */
const BAR_MIN_ELONGATION = 4;
/** ...and at most this bright, as a fraction of its face's brightness. */
const BAR_MAX_BRIGHTNESS = 0.35;
/**
 * Pips belong to a bar's tile within these extents, in bar lengths. Measured over
 * 583 pips in six photos: at most 0.53 across and 1.16 along, from the bar centre.
 */
const TILE_HALF_WIDTH_BARS = 0.65;
/**
 * A tile's outline, in bar lengths from its centre: the face of a free-standing
 * tile measures 0.66 across and 1.30-1.33 along (two photos). Also the area that
 * must be in the photo for a half to be checked.
 */
const TILE_OUTLINE_WIDTH_BARS = 0.66;
const TILE_OUTLINE_LENGTH_BARS = 1.31;
/** Tiles may overlap each other by at most this share of their area (they touch). */
const TILE_MAX_OVERLAP = 0.25;
const TILE_HALF_LENGTH_BARS = 1.3;

/**
 * Finds divider bars among the non-pip blobs and groups pips into each bar's tile
 * halves. A bar must be near-black (the gap between touching tiles, and grain in
 * the table, are not). Each pip goes to the nearest tile whose extent contains it.
 */
function findDominoes(
  rest: readonly Blob[],
  pips: readonly Pip[],
  medianD: number,
  isDarkAsBar: (b: Blob) => boolean,
  W: number,
  H: number,
): Domino[] {
  const bars: Domino[] = [];
  for (const blob of rest) {
    if (blob.majorExtent < BAR_MIN_LENGTH_DIAMETERS * medianD) continue;
    // A pip touching the bar is part of this blob and makes it look too thick:
    // measure the blob again without the pixels of any pip found on it.
    const b = withoutPips(blob, pips, W);
    if (!b) continue;
    if (b.majorExtent < BAR_MIN_LENGTH_DIAMETERS * medianD) continue;
    if (b.minorExtent > BAR_MAX_THICKNESS_DIAMETERS * medianD) continue;
    if (b.majorExtent < BAR_MIN_ELONGATION * Math.max(1, b.minorExtent)) continue;
    if (bars.some((d) => Math.hypot(d.cx - b.cx, d.cy - b.cy) < medianD)) continue;
    // (Testing for face along its sides does not work: on 7s, 9s and 12s pips crowd
    // both sides of the bar. Neither does "inside a filled face": on a small photo
    // the bar cuts its face in two.)
    if (!isDarkAsBar(b)) continue;
    bars.push({
      cx: b.cx,
      cy: b.cy,
      ux: b.ux,
      uy: b.uy,
      barLength: b.majorExtent,
      scale: b.majorExtent,
      halves: [[], []],
      checks: [null, null],
      reads: [null, null],
    });
  }
  if (!bars.length) return bars;
  // Every tile in one photo is the same size, and one bar can measure short where a
  // pip touching it was split off, so size every tile from the median bar.
  const scale = median(bars.map((d) => d.barLength));
  const sized = bars.map((d) => ({ ...d, scale }));
  return assignToDominoes(dropOverlapping(sized), pips, W, H);
}

/**
 * Real tiles never overlap; touching ones share only an edge. A "bar" found in the
 * gap between two rows of tiles makes a phantom tile lying across half of each, so
 * repeatedly drop the tile with the most overlap until none overlaps another by
 * more than TILE_MAX_OVERLAP of its area.
 */
function dropOverlapping(doms: Domino[]): Domino[] {
  const inside = (d: Domino, x: number, y: number): boolean => {
    const dx = x - d.cx;
    const dy = y - d.cy;
    const u = (dx * d.ux + dy * d.uy) / d.scale;
    const v = (-dx * d.uy + dy * d.ux) / d.scale;
    return Math.abs(u) <= TILE_OUTLINE_WIDTH_BARS && Math.abs(v) <= TILE_OUTLINE_LENGTH_BARS;
  };
  // Share of each tile's area covered by any other tile, on a coarse grid.
  const overlap = (d: Domino, others: Domino[]): number => {
    let hit = 0;
    let n = 0;
    const nx = -d.uy;
    const ny = d.ux;
    for (let i = 0; i <= 8; i++)
      for (let j = 0; j <= 16; j++) {
        const u = (i / 8 - 0.5) * 2 * TILE_OUTLINE_WIDTH_BARS * 0.95;
        const v = (j / 16 - 0.5) * 2 * TILE_OUTLINE_LENGTH_BARS * 0.95;
        const x = d.cx + d.scale * (u * d.ux + v * nx);
        const y = d.cy + d.scale * (u * d.uy + v * ny);
        n++;
        if (others.some((o) => o !== d && inside(o, x, y))) hit++;
      }
    return hit / n;
  };
  let cur = doms;
  for (;;) {
    const ov = cur.map((d) => overlap(d, cur));
    const worst = ov.reduce((bi, v, i) => (v > ov[bi] ? i : bi), 0);
    if (!cur.length || ov[worst] <= TILE_MAX_OVERLAP) return cur;
    cur = cur.filter((_, i) => i !== worst);
  }
}

/**
 * Puts each pip into the half of the nearest domino whose extent holds it, and
 * checks every fully visible half against the set's layouts. Pure: returns new
 * dominoes. The app calls this again after a hand correction, so a half fixed by
 * hand stops being flagged.
 */
export function assignToDominoes(
  dominoes: readonly Domino[],
  pips: readonly Pip[],
  W: number,
  H: number,
): Domino[] {
  const out: Domino[] = dominoes.map((d) => ({
    ...d,
    halves: [[], []],
    checks: [null, null],
  }));
  pips.forEach((p, i) => {
    let best: Domino | null = null;
    let bestD = Infinity;
    let bestSide = 0;
    for (const d of out) {
      const dx = p.x - d.cx;
      const dy = p.y - d.cy;
      const u = (dx * d.ux + dy * d.uy) / d.scale;
      const v = (-dx * d.uy + dy * d.ux) / d.scale;
      const nu = Math.abs(u) / TILE_HALF_WIDTH_BARS;
      const nv = Math.abs(v) / TILE_HALF_LENGTH_BARS;
      if (nu > 1 || nv > 1) continue;
      const dist = Math.max(nu, nv);
      if (dist < bestD) {
        bestD = dist;
        best = d;
        bestSide = v < 0 ? 0 : 1;
      }
    }
    if (best) best.halves[bestSide].push(i);
  });

  // Check each half against the set's layouts, in the half's own frame: x along the
  // bar, y away from it, in bar lengths.
  for (const d of out) {
    const nx = -d.uy;
    const ny = d.ux;
    for (const side of [0, 1] as const) {
      // The whole half must be in the photo, or some of its pips cannot be seen.
      if (halfOutline(d, side).some(([x, y]) => x < 0 || y < 0 || x >= W || y >= H)) continue;
      const sgn = side === 0 ? -1 : 1;
      const pts = d.halves[side].map((i) => {
        const dx = pips[i].x - d.cx;
        const dy = pips[i].y - d.cy;
        return [(dx * d.ux + dy * d.uy) / d.scale, (sgn * (dx * nx + dy * ny)) / d.scale] as const;
      });
      // A half the reader read, still holding what it read: flag a near-tie
      // between its best two layouts. After a hand edit, check the edited pips.
      const read = d.reads[side];
      if (read && read.count === pts.length) {
        const fits = !read.unsure;
        d.checks[side] = {
          count: read.count,
          fits,
          suggestion: fits ? null : read.runnerUpCount,
        };
      } else d.checks[side] = checkHalf(pts);
    }
  }
  return out;
}

/**
 * Corners of one half of a domino in image pixels (side 0 is where v < 0), or of
 * the whole tile when `side` is omitted. For drawing, and for the visibility test.
 */
export function halfOutline(d: Domino, side?: 0 | 1): [number, number][] {
  const nx = -d.uy;
  const ny = d.ux;
  const [v0, v1] =
    side === undefined
      ? [-TILE_OUTLINE_LENGTH_BARS, TILE_OUTLINE_LENGTH_BARS]
      : side === 0
        ? [-TILE_OUTLINE_LENGTH_BARS, 0]
        : [0, TILE_OUTLINE_LENGTH_BARS];
  const w = TILE_OUTLINE_WIDTH_BARS;
  return (
    [
      [-w, v0],
      [w, v0],
      [w, v1],
      [-w, v1],
    ] as const
  ).map(([u, v]) => [
    d.cx + d.scale * (u * d.ux + v * nx),
    d.cy + d.scale * (u * d.uy + v * ny),
  ]);
}

/**
 * Splits one blob at its thin parts: keeps only pixels at least
 * CORE_DEPTH_DIAMETERS * singleD from the blob's edge (chamfer distance), and returns
 * one pip per resulting core, or several spread along a core that is still an
 * elongated run of pips. Returns null when no core is pip-sized, or when any core is
 * not plausibly 1..MAX_MERGED_PIPS pips, so the caller falls back to the area-ratio
 * split.
 */
function coreSplit(
  b: Blob,
  singleD: number,
  W: number,
): { x: number; y: number }[] | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const i of b.px) {
    const x = i % W;
    const y = (i - x) / W;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  // One pixel of background padding all round.
  const bw = x1 - x0 + 3;
  const bh = y1 - y0 + 3;
  const INF = 1 << 20;
  const dist = new Int32Array(bw * bh);
  for (const i of b.px) {
    const x = i % W;
    const y = (i - x) / W;
    dist[(y - y0 + 1) * bw + (x - x0 + 1)] = INF;
  }
  // 3-4 chamfer distance transform (units of 1/3 pixel).
  for (let y = 1; y < bh - 1; y++)
    for (let x = 1; x < bw - 1; x++) {
      const q = y * bw + x;
      if (!dist[q]) continue;
      dist[q] = Math.min(
        dist[q],
        dist[q - 1] + 3,
        dist[q - bw] + 3,
        dist[q - bw - 1] + 4,
        dist[q - bw + 1] + 4,
      );
    }
  for (let y = bh - 2; y >= 1; y--)
    for (let x = bw - 2; x >= 1; x--) {
      const q = y * bw + x;
      if (!dist[q]) continue;
      dist[q] = Math.min(
        dist[q],
        dist[q + 1] + 3,
        dist[q + bw] + 3,
        dist[q + bw + 1] + 4,
        dist[q + bw - 1] + 4,
      );
    }

  // The blob is already eroded by one pixel, so a pip of radius R reaches depth R-1.
  const depth = CORE_DEPTH_DIAMETERS * singleD;
  const thr = Math.max(3, Math.round(3 * depth));
  const coreR = Math.max(1, singleD / 2 - 1 - depth);
  const oneCore = Math.PI * coreR * coreR;

  const seen = new Uint8Array(bw * bh);
  const st = new Int32Array(bw * bh);
  const out: { x: number; y: number }[] = [];
  for (let q0 = 0; q0 < bw * bh; q0++) {
    if (seen[q0] || dist[q0] < thr) continue;
    seen[q0] = 1;
    let sp = 0;
    st[sp++] = q0;
    let a = 0;
    let sx = 0;
    let sy = 0;
    let sxx = 0;
    let syy = 0;
    let sxy = 0;
    let peak = 0;
    while (sp) {
      const q = st[--sp];
      const x = q % bw;
      const y = (q - x) / bw;
      if (dist[q] > peak) peak = dist[q];
      a++;
      sx += x;
      sy += y;
      sxx += x * x;
      syy += y * y;
      sxy += x * y;
      for (const nq of [q - 1, q + 1, q - bw, q + bw]) {
        if (!seen[nq] && dist[nq] >= thr) {
          seen[nq] = 1;
          st[sp++] = nq;
        }
      }
    }
    const ratio = a / oneCore;
    if (ratio < CORE_MIN_FRACTION) continue; // a speck where the bar is a bit thick
    // A pip's centre is about one radius from its edge; the middle of a divider bar
    // is half the bar's thickness from it. On sets with small pips the bar is almost a
    // pip radius thick, so a core alone is not proof: its deepest point must be too.
    if (peak / 3 < CORE_MIN_PEAK * (singleD / 2 - 1)) continue;
    const k = Math.max(1, Math.round(ratio));
    if (k > MAX_MERGED_PIPS) return null;
    const cx = sx / a;
    const cy = sy / a;
    const cxx = sxx / a - cx * cx;
    const cyy = syy / a - cy * cy;
    const cxy = sxy / a - cx * cy;
    const th = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
    const ux = Math.cos(th);
    const uy = Math.sin(th);
    const varU = cxx * ux * ux + 2 * cxy * ux * uy + cyy * uy * uy;
    const varV = cxx * uy * uy - 2 * cxy * ux * uy + cyy * ux * ux;
    const major = 2 * Math.sqrt(Math.max(0, 3 * varU));
    const minor = 2 * Math.sqrt(Math.max(0, 3 * varV));
    // A single core is round; a run of k cores is still no thicker than one.
    if (k === 1 && major > 2.5 * Math.max(1, minor) + 2) return null;
    const ax = x0 - 1 + cx;
    const ay = y0 - 1 + cy;
    if (k === 1) {
      out.push({ x: ax, y: ay });
      continue;
    }
    const len = Math.max(major + 2 * depth, singleD * k * 0.8);
    for (let i = 0; i < k; i++) {
      const t = (-0.5 + (2 * i + 1) / (2 * k)) * len;
      out.push({ x: ax + t * ux, y: ay + t * uy });
    }
  }
  return out.length ? out : null;
}

function medianOf(pips: readonly Pip[]): number {
  return median(pips.map((p) => p.r * 2));
}

/**
 * 3-4 chamfer distance (in 1/3 px) from every pixel to the nearest pixel where
 * `src` is 0, over a w x h grid. Pixels on the grid border count as next to 0 only
 * if `borderIsZero`.
 */
function chamfer(src: Uint8Array, w: number, h: number, borderIsZero: boolean): Int32Array {
  const INF = 1 << 28;
  const d = new Int32Array(w * h);
  for (let i = 0; i < w * h; i++) d[i] = src[i] ? INF : 0;
  const edge = borderIsZero ? 0 : INF;
  const at = (x: number, y: number): number =>
    x < 0 || y < 0 || x >= w || y >= h ? edge : d[y * w + x];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const q = y * w + x;
      if (!d[q]) continue;
      d[q] = Math.min(d[q], at(x - 1, y) + 3, at(x, y - 1) + 3, at(x - 1, y - 1) + 4, at(x + 1, y - 1) + 4);
    }
  for (let y = h - 1; y >= 0; y--)
    for (let x = w - 1; x >= 0; x--) {
      const q = y * w + x;
      if (!d[q]) continue;
      d[q] = Math.min(d[q], at(x + 1, y) + 3, at(x, y + 1) + 3, at(x + 1, y + 1) + 4, at(x - 1, y + 1) + 4);
    }
  return d;
}

/**
 * 1 for every pixel inside some face with its holes (pips, divider bar) filled. Each
 * face is closed by `close` px first. Holes are background not reachable from the
 * face's padded bounding box, except across the photo's own edge: a face clipped by
 * the frame keeps its clipped pips enclosed.
 */
function filledFaces(
  faces: readonly Component[],
  label: Int32Array,
  W: number,
  H: number,
  close: number,
): Uint8Array {
  const out = new Uint8Array(W * H);
  const pad = close + 2;
  for (const c of faces) {
    const x0 = c.minX - pad;
    const y0 = c.minY - pad;
    const w = c.maxX - c.minX + 1 + 2 * pad;
    const h = c.maxY - c.minY + 1 + 2 * pad;
    const m = new Uint8Array(w * h);
    for (let y = Math.max(0, c.minY); y <= c.maxY; y++)
      for (let x = c.minX; x <= c.maxX; x++)
        if (label[y * W + x] === c.id) m[(y - y0) * w + (x - x0)] = 1;
    // Closing: dilate (distance to face <= close), then erode back.
    const inv = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) inv[i] = m[i] ? 0 : 1;
    const toFace = chamfer(inv, w, h, false);
    const dil = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) dil[i] = toFace[i] <= 3 * close ? 1 : 0;
    const toBg = chamfer(dil, w, h, false);
    const closed = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) closed[i] = toBg[i] > 3 * close ? 1 : 0;
    // Flood the background from the box border, but not from outside the photo.
    const reached = new Uint8Array(w * h);
    const st = new Int32Array(w * h);
    let sp = 0;
    const seed = (x: number, y: number): void => {
      const gx = x + x0;
      const gy = y + y0;
      if (gx < 0 || gy < 0 || gx >= W || gy >= H) return;
      const q = y * w + x;
      if (closed[q] || reached[q]) return;
      reached[q] = 1;
      st[sp++] = q;
    };
    for (let x = 0; x < w; x++) {
      seed(x, 0);
      seed(x, h - 1);
    }
    for (let y = 0; y < h; y++) {
      seed(0, y);
      seed(w - 1, y);
    }
    // Pixels outside the photo are walls, so a box clipped by the frame still seeds
    // from just inside it where the face does not reach the edge.
    for (let x = 0; x < w; x++) {
      if (y0 < 0) seed(x, -y0);
      if (y0 + h > H) seed(x, H - 1 - y0);
    }
    for (let y = 0; y < h; y++) {
      if (x0 < 0) seed(-x0, y);
      if (x0 + w > W) seed(W - 1 - x0, y);
    }
    while (sp) {
      const q = st[--sp];
      const x = q % w;
      const y = (q - x) / w;
      for (const [nx, ny] of [
        [x - 1, y],
        [x + 1, y],
        [x, y - 1],
        [x, y + 1],
      ])
        if (nx >= 0 && ny >= 0 && nx < w && ny < h) seed(nx, ny);
    }
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const gx = x + x0;
        const gy = y + y0;
        if (gx < 0 || gy < 0 || gx >= W || gy >= H) continue;
        if (!reached[y * w + x]) out[gy * W + gx] = 1;
      }
  }
  return out;
}

/**
 * Drops repeat detections of the same pip (the overlapping search margins of two
 * touching tiles). Keeps the first of each cluster, so the result stays deterministic.
 */
function dedupe(pips: Pip[]): Pip[] {
  const kept: Pip[] = [];
  for (const p of pips) {
    let dup = false;
    for (const q of kept) {
      const lim = DUPLICATE_RADII * Math.min(p.r, q.r);
      if (Math.abs(p.x - q.x) < lim && Math.hypot(p.x - q.x, p.y - q.y) < lim) {
        dup = true;
        break;
      }
    }
    if (!dup) kept.push(p);
  }
  return kept;
}

/** Running saturation-weighted circular mean of hue, plus mean sat/value. */
interface HueAccumulator {
  sin: number;
  cos: number;
  sat: number;
  value: number;
  n: number;
}

function newAcc(): HueAccumulator {
  return { sin: 0, cos: 0, sat: 0, value: 0, n: 0 };
}

function finishAcc(acc: HueAccumulator): HueStat | null {
  if (!acc.n) return null;
  let hue = (Math.atan2(acc.sin, acc.cos) * 180) / Math.PI;
  if (hue < 0) hue += 360;
  return {
    hue,
    sat: acc.sat / acc.n,
    value: acc.value / acc.n,
    samples: acc.n,
  };
}

function addPixel(
  acc: HueAccumulator,
  r: number,
  g: number,
  b: number,
  v: number,
  s: number,
): void {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const c = mx - mn;
  let h = 0;
  if (c > 0) {
    if (mx === r) h = ((g - b) / c) % 6;
    else if (mx === g) h = (b - r) / c + 2;
    else h = (r - g) / c + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const rad = (h * Math.PI) / 180;
  acc.sin += s * Math.sin(rad);
  acc.cos += s * Math.cos(rad);
  acc.sat += s;
  acc.value += v;
  acc.n++;
}

/**
 * Samples the pixels inside each detected pip and folds them into the owning tile's
 * colour summary, and into one of the tile's two halves (which side of the divider
 * bar the pip sits on, by the sign of its coordinate along the face's long axis).
 */
function measureTileColours(
  tiles: Tile[],
  pips: readonly Pip[],
  rects: readonly OrientedRect[],
  faces: readonly Component[],
  data: Uint8ClampedArray,
  V: Uint8Array,
  Sat: Uint8Array,
  W: number,
  H: number,
): void {
  if (!tiles.length) return;
  const whole = tiles.map(() => newAcc());
  const halves = tiles.map(() => [newAcc(), newAcc()]);

  for (const p of pips) {
    const ti = p.tile;
    if (ti == null || ti < 0 || ti >= tiles.length) continue;
    const R = rects[ti];
    const faceV = faces[ti].meanV;
    const pu = (p.x - R.mx) * R.ux + (p.y - R.my) * R.uy;
    const half = pu < 0 ? 0 : 1;
    const rad = Math.max(1, p.r * HUE_SAMPLE_RADIUS);
    const x0 = Math.max(0, Math.floor(p.x - rad));
    const x1 = Math.min(W - 1, Math.ceil(p.x + rad));
    const y0 = Math.max(0, Math.floor(p.y - rad));
    const y1 = Math.min(H - 1, Math.ceil(p.y + rad));
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const dx = x - p.x;
        const dy = y - p.y;
        if (dx * dx + dy * dy > rad * rad) continue;
        const i = y * W + x;
        if (!(faceV - V[i] > PIP_DARKER_BY || Sat[i] > PIP_MAX_SAT)) continue;
        const j = i * 4;
        const r = data[j];
        const g = data[j + 1];
        const b = data[j + 2];
        addPixel(whole[ti], r, g, b, V[i], Sat[i]);
        addPixel(halves[ti][half], r, g, b, V[i], Sat[i]);
      }
  }

  tiles.forEach((t, i) => {
    t.dominantHue = finishAcc(whole[i]);
    t.halves = [finishAcc(halves[i][0]), finishAcc(halves[i][1])];
  });
}

/** Per-tile pip counts for a set of pips (loose pips are excluded). */
export function tileCounts(pips: readonly Pip[], tileCount: number): number[] {
  const counts = new Array<number>(tileCount).fill(0);
  for (const p of pips) {
    if (p.tile != null && p.tile >= 0 && p.tile < tileCount) counts[p.tile]++;
  }
  return counts;
}

/** Decoded photo, already sized for analysis. */
export interface LoadedImage {
  /** Full-resolution decoded source; draw it at `width` x `height`. */
  source: CanvasImageSource;
  /** Target width after clamping to `maxDim`. */
  width: number;
  /** Target height after clamping to `maxDim`. */
  height: number;
  /** Frees the underlying ImageBitmap, if any. Safe to call more than once. */
  release: () => void;
}

/**
 * Decode a picked file into something drawable, with the prototype's fallback chain:
 * `createImageBitmap` first, then FileReader -> data URL -> `Image`. Throws an Error
 * with a user-facing message (including the HEIC hint) when both routes fail.
 * DOM-dependent, unlike the rest of this module.
 */
export async function loadImageToCanvasSize(
  file: File,
  maxDim: number,
): Promise<LoadedImage> {
  let source: CanvasImageSource;
  let w: number;
  let h: number;
  let release = () => {};

  try {
    const bmp = await createImageBitmap(file);
    source = bmp;
    w = bmp.width;
    h = bmp.height;
    release = () => bmp.close();
  } catch (e1) {
    try {
      const dataUrl = await new Promise<string>((res, rej) => {
        const r = new FileReader();
        r.onload = () => res(String(r.result));
        r.onerror = () => rej(r.error ?? new Error('read failed'));
        r.readAsDataURL(file);
      });
      const im = await new Promise<HTMLImageElement>((res, rej) => {
        const i = new Image();
        i.onload = () => res(i);
        i.onerror = () => rej(new Error('img decode failed'));
        i.src = dataUrl;
      });
      source = im;
      w = im.naturalWidth;
      h = im.naturalHeight;
    } catch (e2) {
      const m1 = e1 instanceof Error ? e1.message : String(e1);
      const m2 = e2 instanceof Error ? e2.message : String(e2);
      throw new Error(
        `Could not decode this photo (${file.type || 'unknown type'}). ` +
          'If it is HEIC, set Settings → Camera → Formats to "Most Compatible" ' +
          `and reshoot. [${m1}; ${m2}]`,
      );
    }
  }

  const scale = Math.min(1, maxDim / Math.max(w, h));
  return {
    source,
    width: Math.round(w * scale),
    height: Math.round(h * scale),
    release,
  };
}
