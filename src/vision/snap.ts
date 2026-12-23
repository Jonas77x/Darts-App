import { calibrationBoardPoints, RADII, type Point } from "./board";
import { boardToCanonical, calibrate, canonicalToBoard, canonicalToImageH, DEFAULT_VIEW, pxPerMm, type CanonicalView } from "./calibration";
import { applyH, mul3, solveLinear, type Mat3 } from "./homography";
import type { RGBAImage } from "./image";

/**
 * Pulls the top-down view exactly onto the board: measures where the coloured
 * rings and the segment borders really are and corrects the view until they
 * lie where they belong.
 *
 * Finding the board (autocalib.ts) is only good to about 2 mm. Everything
 * after it follows the first picture (align.ts), so that error stays for the
 * whole game: with a tip measured to 1 mm it is the main reason for a treble
 * read as a single. Darts, shadows and hands are outliers and get no weight.
 */

export type SnapResult = {
  /** Maps true canonical coordinates to where they are in the given view. */
  H: Mat3;
  /** False if too little of the board was visible or it does not fit. */
  ok: boolean;
  /** Largest correction (mm) of a point on the double ring. */
  shift: number;
  /** Typical distance (mm) between measured and expected borders afterwards. */
  rest: number;
  /** How many borders were measured and fit. */
  used: number;
};

const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
/** A measured border: a point (mm), the direction across the border, and how far along it the border was found (mm). */
type Border = { x: number; y: number; nx: number; ny: number; d: number; kind: number };

const TREBLE_MID = (RADII.trebleInner + RADII.trebleOuter) / 2;
const DOUBLE_MID = (RADII.doubleInner + RADII.doubleOuter) / 2;
const STEP_MM = 0.25;
const MIN_USED = 120;
const MAX_REST_MM = 0.8;
const MAX_SHIFT_MM = 12;

/**
 * @param img a picture
 * @param toImage maps canonical coordinates of `view` to picture coordinates (identity for a top-down picture)
 */
export function snapToBoard(img: RGBAImage, view: CanonicalView, toImage: Mat3 = IDENTITY): SnapResult {
  const k = pxPerMm(view), c = view.size / 2;
  const fail: SnapResult = { H: IDENTITY, ok: false, shift: 0, rest: Infinity, used: 0 };
  let H: Mat3 = IDENTITY;
  let rest = Infinity, used = 0;
  for (let round = 0; round < 5; round++) {
    // board mm -> picture px with the correction so far
    const T = mul3(mul3(toImage, H), [k, 0, c, 0, -k, c, 0, 0, 1]);
    const borders = ringBorders(img, T);
    // the segment borders are only looked for nearby, so the rings come first
    if (round > 0) borders.push(...segmentBorders(img, T));
    const fit = solve(borders);
    if (!fit) return fail;
    // the fit is in mm around the bull; bring it to canonical px
    const M: Mat3 = [k, 0, c, 0, -k, c, 0, 0, 1];
    const Minv: Mat3 = [1 / k, 0, -c / k, 0, -1 / k, c / k, 0, 0, 1];
    H = mul3(H, mul3(M, mul3(fit.H, Minv)));
    H = H.map((v) => v / H[8]) as Mat3;
    rest = fit.rest;
    used = fit.used;
  }
  let shift = 0;
  for (let a = 0; a < 360; a += 45) {
    const t = (a * Math.PI) / 180;
    const p = { x: c + DOUBLE_MID * k * Math.cos(t), y: c + DOUBLE_MID * k * Math.sin(t) };
    const q = applyH(H, p);
    const b0 = canonicalToBoard(view, p.x, p.y), b1 = canonicalToBoard(view, q.x, q.y);
    shift = Math.max(shift, Math.hypot(b1.x - b0.x, b1.y - b0.y));
  }
  const ok = used >= MIN_USED && rest < MAX_REST_MM && shift < MAX_SHIFT_MM;
  return ok ? { H, ok, shift, rest, used } : { ...fail, shift, rest, used };
}

/**
 * Check a board position (the four calibration points in a camera picture)
 * and make it exact. `ok` is the best sign that the board really is there:
 * its rings and segment borders were found where they belong. It cannot tell
 * which number is on top: the pattern repeats every 36 degrees.
 */
export function refineBoard(frame: RGBAImage, points: Point[]): { points: Point[]; ok: boolean; shift: number; rest: number } {
  const toImage = canonicalToImageH(calibrate(points, frame.width, frame.height), DEFAULT_VIEW);
  const s = snapToBoard(frame, DEFAULT_VIEW, toImage);
  const exact = mul3(toImage, s.H);
  return {
    points: s.ok ? calibrationBoardPoints().map((p) => applyH(exact, boardToCanonical(DEFAULT_VIEW, p))) : points,
    ok: s.ok,
    shift: s.shift,
    rest: s.rest,
  };
}

/** Colour at a board point (mm), or false outside the picture. */
function colourAt(img: RGBAImage, T: Mat3, x: number, y: number, out: Float64Array): boolean {
  const w = T[6] * x + T[7] * y + T[8];
  const u = (T[0] * x + T[1] * y + T[2]) / w - 0.5, v = (T[3] * x + T[4] * y + T[5]) / w - 0.5;
  if (!(u >= 0 && v >= 0 && u < img.width - 1 && v < img.height - 1)) return false;
  const u0 = u | 0, v0 = v | 0, fu = u - u0, fv = v - v0;
  const i = (v0 * img.width + u0) * 4, j = i + img.width * 4;
  const d = img.data;
  if (!d[i + 3] || !d[i + 7] || !d[j + 3] || !d[j + 7]) return false;
  for (let ch = 0; ch < 3; ch++) out[ch] = (d[i + ch] * (1 - fu) + d[i + 4 + ch] * fu) * (1 - fv) + (d[j + ch] * (1 - fu) + d[j + 4 + ch] * fu) * fv;
  return true;
}

/** The middle of the red and green rings, every 2 degrees. */
function ringBorders(img: RGBAImage, T: Mat3): Border[] {
  const res: Border[] = [];
  const rgb = new Float64Array(3);
  const reach = 13;
  const n = Math.round((2 * reach) / STEP_MM) + 1;
  const strength = new Float64Array(n);
  for (let kind = 0; kind < 2; kind++) {
    const mid = kind ? DOUBLE_MID : TREBLE_MID;
    for (let deg = 0; deg < 360; deg += 2) {
      // the segment borders sit at 9 + 18 k degrees; stay clear of them
      const rel = (((deg - 9) % 18) + 18) % 18;
      if (rel < 1.5 || rel > 16.5) continue;
      const cos = Math.cos((deg * Math.PI) / 180), sin = Math.sin((deg * Math.PI) / 180);
      let max = 0, at = 0, seen = true;
      for (let i = 0; i < n && seen; i++) {
        const r = mid - reach + i * STEP_MM;
        seen = colourAt(img, T, r * cos, r * sin, rgb);
        const [R, G, B] = rgb;
        strength[i] = Math.max(R - Math.max(G, B), G - Math.max(R, B)) / (R + G + B + 30);
        if (strength[i] > max) {
          max = strength[i];
          at = i;
        }
      }
      if (!seen || max < 0.12) continue;
      const half = max / 2;
      let lo = at, hi = at;
      while (lo > 0 && strength[lo - 1] > half) lo--;
      while (hi < n - 1 && strength[hi + 1] > half) hi++;
      if (lo === 0 || hi === n - 1) continue;
      const from = lo - (strength[lo] - half) / (strength[lo] - strength[lo - 1]);
      const to = hi + (strength[hi] - half) / (strength[hi] - strength[hi + 1]);
      const width = (to - from) * STEP_MM;
      if (width < 5.5 || width > 10.5) continue;
      res.push({ x: mid * cos, y: mid * sin, nx: cos, ny: sin, d: ((from + to) / 2) * STEP_MM - reach, kind });
    }
  }
  return res;
}

const SEGMENT_RADII = [35, 45, 55, 65, 75, 85, 117, 125, 133, 141, 149];

/** The borders between the black and the light single fields. */
function segmentBorders(img: RGBAImage, T: Mat3): Border[] {
  const res: Border[] = [];
  const rgb = new Float64Array(3);
  const reach = 4.5;
  const n = Math.round((2 * reach) / STEP_MM) + 1;
  const side = Math.round(1.5 / STEP_MM);
  const light = new Float64Array(n);
  for (let s = 0; s < 20; s++) {
    const t = ((9 + 18 * s) * Math.PI) / 180;
    const cos = Math.cos(t), sin = Math.sin(t);
    for (const r of SEGMENT_RADII) {
      let seen = true;
      for (let i = 0; i < n && seen; i++) {
        const e = i * STEP_MM - reach;
        seen = colourAt(img, T, r * cos - e * sin, r * sin + e * cos, rgb);
        light[i] = rgb[0] + rgb[1] + rgb[2];
      }
      if (!seen) continue;
      let a = 0, b = 0;
      for (let i = 0; i < side; i++) {
        a += light[i] / side;
        b += light[n - 1 - i] / side;
      }
      if (Math.max(a, b) < 1.6 * Math.min(a, b) + 10) continue;
      const half = (a + b) / 2, up = b > a ? 1 : -1;
      const cross: number[] = [];
      for (let i = 1; i < n; i++) {
        const p = (light[i - 1] - half) * up, q = (light[i] - half) * up;
        if (p * q <= 0 && p !== q) cross.push(i - 1 + p / (p - q));
      }
      // one clean step from black to light, or something is in the way
      if (cross.length !== 1) continue;
      res.push({ x: r * cos, y: r * sin, nx: -sin, ny: cos, d: cross[0] * STEP_MM - reach, kind: up > 0 ? 2 : 3 });
    }
  }
  return res;
}

/**
 * Small homography (mm) that explains the measured borders, robust against
 * outliers. Two extra unknowns take up what is no misplacement: rings printed
 * a little further in or out than the norm, and the wire, which counts as light
 * and pushes every segment border towards the black side.
 */
function solve(borders: Border[]): { H: Mat3; rest: number; used: number } | null {
  if (borders.length < 40) return null;
  const N = 10, S = DOUBLE_MID;
  const rows = borders.map((b) => {
    const x = b.x / S, y = b.y / S;
    const { nx, ny } = b;
    const along = x * nx + y * ny;
    return [x * nx, y * nx, nx, x * ny, y * ny, ny, -x * along, -y * along, b.kind === 0 ? -1 : b.kind === 1 ? 1 : 0, b.kind === 2 ? -1 : b.kind === 3 ? 1 : 0];
  });
  let p = new Array(N).fill(0);
  const off = (i: number) => borders[i].d - rows[i].reduce((s, v, j) => s + v * p[j], 0);
  const middle = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1];
  let limit = Infinity;
  for (let it = 0; it < 12; it++) {
    const A = Array.from({ length: N }, (_, i) => Array.from({ length: N }, (_, j) => (i === j ? 1e-3 : 0)));
    const g = new Array(N).fill(0);
    for (let i = 0; i < rows.length; i++) {
      const e = it ? Math.abs(off(i)) / limit : 0;
      if (e >= 1) continue;
      const w = (1 - e * e) ** 2;
      for (let a = 0; a < N; a++) {
        g[a] += w * rows[i][a] * borders[i].d;
        for (let b = 0; b < N; b++) A[a][b] += w * rows[i][a] * rows[i][b];
      }
    }
    try {
      p = solveLinear(A, g);
    } catch {
      return null;
    }
    limit = Math.max(1, 4.5 * middle(rows.map((_, i) => Math.abs(off(i)))));
  }
  const errs = rows.map((_, i) => Math.abs(off(i))).filter((e) => e < limit);
  if (!errs.length) return null;
  const H: Mat3 = [1 + p[0] / S, p[1] / S, p[2], p[3] / S, 1 + p[4] / S, p[5], p[6] / (S * S), p[7] / (S * S), 1];
  return { H, rest: middle(errs), used: errs.length };
}
