import { invert3, mul3, type Mat3 } from "./homography";
import type { RGBAImage } from "./image";

/**
 * Keeps the top-down view steady while the phone slowly sags or tilts in its
 * holder (seen in real test videos: a few pixels within a minute, enough to
 * make every wire and number light up in the difference images).
 *
 * Estimates the homography that maps the reference picture (the empty board)
 * onto the current one: robust Lucas-Kanade (inverse compositional) on small
 * grey copies, coarse to fine. Darts, shadows and hands are outliers and get
 * no weight.
 */

export type AlignResult = {
  /** Maps reference canonical coordinates to current canonical coordinates. */
  H: Mat3;
  /** False if the estimate is not trustworthy (too much of the picture changed). */
  ok: boolean;
  /** Largest movement (canonical px) of a point on the board edge. */
  shift: number;
  /** Fraction of the compared (textured) pixels that match within 20 grey levels after alignment. */
  inliers: number;
};

type Gray = { w: number; h: number; f: number; data: Float32Array; valid: Uint8Array };

/** Grey copy reduced by the integer factor f; only pixels inside the circle of the given radius (fraction of the size) are valid. */
function grey(img: RGBAImage, f: number, radiusFrac: number): Gray {
  const w = Math.floor(img.width / f), h = Math.floor(img.height / f);
  const data = new Float32Array(w * h);
  const valid = new Uint8Array(w * h);
  const c = img.width / 2;
  const r = radiusFrac * c;
  const d = img.data;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const dx = (x + 0.5) * f - c, dy = (y + 0.5) * f - c;
      if (dx * dx + dy * dy > r * r) continue;
      let s = 0, ok = 1;
      for (let yy = y * f; yy < (y + 1) * f; yy++)
        for (let xx = x * f; xx < (x + 1) * f; xx++) {
          const o = (yy * img.width + xx) * 4;
          if (d[o + 3] === 0) ok = 0;
          s += d[o] + 2 * d[o + 1] + d[o + 2];
        }
      if (!ok) continue;
      data[y * w + x] = s / (4 * f * f);
      valid[y * w + x] = 1;
    }
  return { w, h, f, data, valid };
}

function sample(g: Gray, x: number, y: number): number {
  // x, y in reduced pixel coordinates (pixel centres at integers)
  if (!(x >= 0 && y >= 0 && x < g.w - 1 && y < g.h - 1)) return NaN;
  const x0 = x | 0, y0 = y | 0;
  const i = y0 * g.w + x0;
  if (!g.valid[i] || !g.valid[i + 1] || !g.valid[i + g.w] || !g.valid[i + g.w + 1]) return NaN;
  const fx = x - x0, fy = y - y0;
  const d = g.data;
  return (d[i] * (1 - fx) + d[i + 1] * fx) * (1 - fy) + (d[i + g.w] * (1 - fx) + d[i + g.w + 1] * fx) * fy;
}

function solve(A: Float64Array, b: Float64Array, n: number): Float64Array | null {
  // Gaussian elimination with partial pivoting on a copy
  const M = new Float64Array(n * (n + 1));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) M[i * (n + 1) + j] = A[i * n + j];
    M[i * (n + 1) + n] = b[i];
  }
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r * (n + 1) + c]) > Math.abs(M[p * (n + 1) + c])) p = r;
    if (Math.abs(M[p * (n + 1) + c]) < 1e-12) return null;
    if (p !== c) for (let j = 0; j <= n; j++) [M[c * (n + 1) + j], M[p * (n + 1) + j]] = [M[p * (n + 1) + j], M[c * (n + 1) + j]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const k = M[r * (n + 1) + c] / M[c * (n + 1) + c];
      if (k === 0) continue;
      for (let j = c; j <= n; j++) M[r * (n + 1) + j] -= k * M[c * (n + 1) + j];
    }
  }
  const x = new Float64Array(n);
  for (let i = 0; i < n; i++) x[i] = M[i * (n + 1) + n] / M[i * (n + 1) + i];
  return x;
}

const NP = 9; // 8 homography parameters + brightness offset

type Template = { n: number; us: Float32Array; vs: Float32Array; tv: Float32Array; sd: Float32Array; f: number };

/** Points of the reference used for one pyramid level (only those with some texture), with their steepest-descent images. */
function makeTemplate(T: Gray, size: number): Template {
  const C = size / 2, S = size / 2;
  const { w, h, f } = T;
  const k = (S / f) * 0.5; // d/du = (S/f) d/dx (reduced px), central difference /2
  const cand: number[] = [];
  const mags: number[] = [];
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (!(T.valid[i] && T.valid[i - 1] && T.valid[i + 1] && T.valid[i - w] && T.valid[i + w])) continue;
      cand.push(i);
      mags.push(Math.abs(T.data[i + 1] - T.data[i - 1]) + Math.abs(T.data[i + w] - T.data[i - w]));
    }
  // flat pixels carry no information about the position: keep the textured 40 % (but all on small levels)
  const sorted = Float32Array.from(mags).sort();
  const minMag = cand.length > 20000 ? sorted[Math.floor(sorted.length * 0.6)] : -1;
  const pts = cand.filter((_, j) => mags[j] > minMag);
  const n = pts.length;
  const sd = new Float32Array(n * NP);
  const tv = new Float32Array(n);
  const us = new Float32Array(n), vs = new Float32Array(n);
  for (let p = 0; p < n; p++) {
    const i = pts[p];
    const x = i % w, y = (i / w) | 0;
    const u = ((x + 0.5) * f - C) / S, v = ((y + 0.5) * f - C) / S;
    us[p] = u;
    vs[p] = v;
    tv[p] = T.data[i];
    const gx = (T.data[i + 1] - T.data[i - 1]) * k;
    const gy = (T.data[i + w] - T.data[i - w]) * k;
    const o = p * NP;
    sd[o] = gx * u;
    sd[o + 1] = gx * v;
    sd[o + 2] = gx;
    sd[o + 3] = gy * u;
    sd[o + 4] = gy * v;
    sd[o + 5] = gy;
    sd[o + 6] = -gx * u * u - gy * u * v;
    sd[o + 7] = -gx * u * v - gy * v * v;
    sd[o + 8] = 1;
  }
  return { n, us, vs, tv, sd, f };
}

/**
 * One pyramid level. `Hn` works in normalised coordinates (centre 0, edge ±1)
 * and is refined in place; returns the inlier fraction.
 */
function refineLevel(tpl: Template, I: Gray, Hn: Mat3, bias: { v: number }, size: number, iterations: number): number {
  const C = size / 2, S = size / 2;
  const { n, us, vs, tv, sd, f } = tpl;
  if (n < 200) return 0;
  const res = new Float32Array(n);
  const abs = new Float32Array(n);
  let inl = 0;
  for (let it = 0; it < iterations; it++) {
    let m = 0;
    for (let p = 0; p < n; p++) {
      const u = us[p], v = vs[p];
      const W = Hn[6] * u + Hn[7] * v + Hn[8];
      const X = ((Hn[0] * u + Hn[1] * v + Hn[2]) / W) * S + C;
      const Y = ((Hn[3] * u + Hn[4] * v + Hn[5]) / W) * S + C;
      const val = sample(I, X / f - 0.5, Y / f - 0.5);
      if (Number.isNaN(val)) {
        res[p] = NaN;
        continue;
      }
      const r = val - tv[p] - bias.v;
      res[p] = r;
      abs[m++] = Math.abs(r);
    }
    if (m < n * 0.3) return 0;
    const sorted = abs.subarray(0, m).sort();
    const sigma = Math.max(1.5, 1.4826 * sorted[m >> 1]);
    // Huber weights: darts and hands get little weight, but misaligned
    // edges (large residuals too) still pull the estimate into place.
    const c = 2 * sigma;
    const cut = 12 * sigma;
    const A = new Float64Array(NP * NP);
    const b = new Float64Array(NP);
    inl = 0;
    for (let p = 0; p < n; p++) {
      const r = res[p];
      if (Number.isNaN(r) || Math.abs(r) >= cut) continue;
      const ar = Math.abs(r);
      const wgt = ar <= c ? 1 : c / ar;
      if (ar < 20) inl++;
      const o = p * NP;
      for (let a = 0; a < NP; a++) {
        const sa = sd[o + a] * wgt;
        b[a] += sa * r;
        for (let q = a; q < NP; q++) A[a * NP + q] += sa * sd[o + q];
      }
    }
    for (let a = 0; a < NP; a++) for (let q = 0; q < a; q++) A[a * NP + q] = A[q * NP + a];
    const dp = solve(A, b, NP);
    if (!dp) return 0;
    const D: Mat3 = [1 + dp[0], dp[1], dp[2], dp[3], 1 + dp[4], dp[5], dp[6], dp[7], 1];
    const next = mul3(Hn, invert3(D));
    for (let j = 0; j < 9; j++) Hn[j] = next[j] / next[8];
    bias.v += dp[8];
    const step = Math.max(Math.abs(dp[2]), Math.abs(dp[5]), Math.abs(dp[0]) + Math.abs(dp[1]), Math.abs(dp[3]) + Math.abs(dp[4]));
    if (step * S < 0.01) break;
  }
  return inl / n;
}

/** Pyramid levels: reduced size (px) and iterations. */
const LEVELS: [number, number][] = [
  [120, 20],
  [240, 10],
  [360, 8],
];
const templates = new WeakMap<RGBAImage, Template[]>();

/**
 * Homography that maps the reference picture onto the current one (both
 * canonical views of the same size). Applied to the warp, it brings the
 * current picture back in line with the reference.
 */
export function alignToReference(ref: RGBAImage, cur: RGBAImage, maxShift = 4): AlignResult {
  const size = ref.width;
  const Hn: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const bias = { v: 0 };
  let inliers = 0;
  // coarse to fine: 1/6 and 1/3 of the canonical size (720 → 120 → 240 px)
  let pyramid = templates.get(ref);
  if (!pyramid) {
    pyramid = LEVELS.map(([div]) => makeTemplate(grey(ref, Math.max(1, Math.round(size / div)), 0.97), size));
    templates.set(ref, pyramid);
  }
  for (let l = 0; l < LEVELS.length; l++) {
    const tpl = pyramid[l];
    const I = grey(cur, tpl.f, 1);
    inliers = refineLevel(tpl, I, Hn, bias, size, LEVELS[l][1]);
    if (inliers === 0) break;
  }
  const C = size / 2, S = size / 2;
  const N: Mat3 = [1 / S, 0, -C / S, 0, 1 / S, -C / S, 0, 0, 1];
  const Ninv: Mat3 = [S, 0, C, 0, S, C, 0, 0, 1];
  let H = mul3(Ninv, mul3(Hn, N));
  H = H.map((x) => x / H[8]) as Mat3;
  let shift = 0;
  for (let a = 0; a < 360; a += 45) {
    const t = (a * Math.PI) / 180;
    const x = C + 0.75 * S * Math.cos(t), y = C + 0.75 * S * Math.sin(t);
    const W = H[6] * x + H[7] * y + H[8];
    shift = Math.max(shift, Math.hypot((H[0] * x + H[1] * y + H[2]) / W - x, (H[3] * x + H[4] * y + H[5]) / W - y));
  }
  // A hand in front of the board leaves many pixels that do not fit; and the
  // phone only drifts slowly, so a big jump is not trusted here (the station
  // finds the board again by itself when the camera really moved).
  const ok = inliers > 0.85 && Number.isFinite(shift) && shift < maxShift;
  return { H: ok ? H : [1, 0, 0, 0, 1, 0, 0, 0, 1], ok, shift, inliers };
}
