import { calibrationBoardPoints, polar, RADII, type Point } from "./board";
import { computeHomography, applyH, mul3, type Mat3 } from "./homography";
import { boxBlur, downsample, type RGBAImage } from "./image";

/**
 * Automatic calibration: finds the dartboard in a camera picture and returns
 * the four calibration points (same as tapping them by hand).
 *
 * 1. Red and green pixels (double, treble and bull rings) locate the board.
 * 2. An ellipse through the outermost of them is the double ring: a first,
 *    affine guess of the board's position, size and tilt.
 * 3. That guess is refined to a full perspective mapping by matching the
 *    known board pattern (red/green rings, black/cream segments, the edges
 *    between them) against the picture.
 * 4. The ring colours repeat every 36°, so the solution is finally turned so
 *    that the 20 points up in the picture (boards hang with the 20 on top).
 */

const DEBUG = typeof process !== "undefined" && !!process.env?.AUTOCALIB_DEBUG;

export type PictureCheck = { label: string; ok: boolean; text: string };

export type AutoCalibResult = {
  points: Point[];
  /** 0..1, how well the board pattern matches the picture. */
  quality: number;
  /** Light, distance, angle and detection checks, with German texts. */
  checks: PictureCheck[];
  /** Texts of the checks that are not ok. */
  warnings: string[];
};

/** Below this quality the board counts as not found. */
export const MIN_QUALITY = 0.3;
/** Below this the result should be checked by eye. */
export const GOOD_QUALITY = 0.6;

type Sampler = { w: number; h: number; data: Float32Array };

export function toSampler(img: RGBAImage, blur = 0): Sampler {
  const n = img.width * img.height;
  const data = new Float32Array(n * 3);
  for (let c = 0; c < 3; c++) {
    const ch = new Float32Array(n);
    for (let i = 0; i < n; i++) ch[i] = img.data[i * 4 + c];
    if (blur > 0) boxBlur(ch, img.width, img.height, blur);
    for (let i = 0; i < n; i++) data[i * 3 + c] = ch[i];
  }
  return { w: img.width, h: img.height, data };
}

function sample(s: Sampler, x: number, y: number, out: number[]): boolean {
  x -= 0.5;
  y -= 0.5;
  if (!(x >= 0 && y >= 0 && x < s.w - 1 && y < s.h - 1)) return false;
  const x0 = x | 0, y0 = y | 0;
  const fx = x - x0, fy = y - y0;
  const i00 = (y0 * s.w + x0) * 3, i01 = i00 + 3, i10 = i00 + s.w * 3, i11 = i10 + 3;
  for (let c = 0; c < 3; c++) {
    out[c] =
      s.data[i00 + c] * (1 - fx) * (1 - fy) + s.data[i01 + c] * fx * (1 - fy) + s.data[i10 + c] * (1 - fx) * fy + s.data[i11 + c] * fx * fy;
  }
  return true;
}

const redness = (c: number[]) => (c[0] - Math.max(c[1], c[2])) / (c[0] + c[1] + c[2] + 40);
const greenness = (c: number[]) => (c[1] - Math.max(c[0], c[2])) / (c[0] + c[1] + c[2] + 40);
const lum = (c: number[]) => (0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]) / 255;

/** Segment i (0 = the 20) has black singles and red rings when i is even. */
const isDarkSegment = (i: number) => i % 2 === 0;

type Probe = { a: Point; b: Point; kind: "red" | "green" | "light" | "ringVsRest" | "plain" | "colourful"; ring?: "red" | "green"; w: number };

/** Sample pairs in board mm. Each pair scores positively if the picture looks like a board there. */
export function buildProbes(fine: boolean): Probe[] {
  const P: Probe[] = [];
  for (let i = 0; i < 20; i++) {
    const a = 90 - 18 * i;
    const ring: "red" | "green" = isDarkSegment(i) ? "red" : "green";
    const angles = fine ? [a - 4.5, a, a + 4.5] : [a];
    for (const t of angles) {
      // ring colour inside the double and treble ring
      P.push({ a: polar(166, t), b: polar(166, t), kind: ring, w: 1 });
      P.push({ a: polar(103, t), b: polar(103, t), kind: ring, w: 1 });
      if (fine) {
        // ring edges: ring colour inside the ring, not outside
        const e = 1.8;
        P.push({ a: polar(RADII.doubleOuter - e, t), b: polar(RADII.doubleOuter + e, t), kind: "ringVsRest", ring, w: 1.5 });
        P.push({ a: polar(RADII.doubleInner + e, t), b: polar(RADII.doubleInner - e, t), kind: "ringVsRest", ring, w: 1.5 });
        P.push({ a: polar(RADII.trebleOuter - e, t), b: polar(RADII.trebleOuter + e, t), kind: "ringVsRest", ring, w: 1.5 });
        P.push({ a: polar(RADII.trebleInner + e, t), b: polar(RADII.trebleInner - e, t), kind: "ringVsRest", ring, w: 1.5 });
      }
    }
    // no ring colour in the singles and just outside the double ring
    for (const r of fine ? [45, 70, 130, 145, 182] : [60, 135, 185]) P.push({ a: polar(r, a), b: polar(r, a), kind: "plain", w: 0.7 });
    // singles: the cream one brighter than the black neighbour
    const radii = fine ? [35, 55, 75, 90, 120, 140, 155] : [50, 80, 130, 150];
    for (const r of radii) {
      const j = (i + 1) % 20;
      const dark = isDarkSegment(i) ? i : j;
      const light = isDarkSegment(i) ? j : i;
      if (fine) {
        // across the wire between segment i and i+1, 1.5 mm to each side
        const wire = 90 - 18 * i - 9;
        const off = (1.5 / r) * (180 / Math.PI);
        const pl = polar(r, light === i ? wire + off : wire - off);
        const pd = polar(r, dark === i ? wire + off : wire - off);
        P.push({ a: pl, b: pd, kind: "light", w: 1 });
      } else {
        P.push({ a: polar(r, 90 - 18 * light), b: polar(r, 90 - 18 * dark), kind: "light", w: 1 });
      }
    }
  }
  // bull: green outer bull, red inner bull
  for (let k = 0; k < 8; k++) P.push({ a: polar(11, k * 45), b: polar(11, k * 45), kind: "green", w: 0.5 });
  P.push({ a: { x: 0, y: 0 }, b: { x: 0, y: 0 }, kind: "red", w: 1 });
  return P;
}

export function score(s: Sampler, H: Mat3, probes: Probe[]): number {
  const ca = [0, 0, 0];
  const cb = [0, 0, 0];
  let total = 0;
  let wsum = 0;
  for (const p of probes) {
    const ia = applyH(H, p.a);
    if (!sample(s, ia.x, ia.y, ca)) {
      wsum += p.w;
      total -= 0.2 * p.w;
      continue;
    }
    let v = 0;
    switch (p.kind) {
      case "red":
        v = redness(ca) - Math.max(0, greenness(ca));
        break;
      case "green":
        v = greenness(ca) - Math.max(0, redness(ca));
        break;
      case "colourful":
        v = Math.abs(redness(ca)) + Math.abs(greenness(ca)) - 0.15;
        break;
      case "plain":
        v = 0.15 - Math.abs(redness(ca)) - Math.abs(greenness(ca));
        break;
      case "light": {
        const ib = applyH(H, p.b);
        if (!sample(s, ib.x, ib.y, cb)) continue;
        v = Math.tanh(4 * (lum(ca) - lum(cb))) * 0.5;
        break;
      }
      case "ringVsRest": {
        const ib = applyH(H, p.b);
        if (!sample(s, ib.x, ib.y, cb)) continue;
        const f = p.ring === "red" ? redness : greenness;
        v = f(ca) - f(cb);
        break;
      }
    }
    total += p.w * v;
    wsum += p.w;
  }
  return wsum ? total / wsum : -1;
}

/** Ring colour probes that do not depend on the rotation of the board. */
function rotationFreeProbes(): Probe[] {
  const P: Probe[] = [];
  for (let k = 0; k < 40; k++) {
    const a = k * 9;
    for (const r of [166, 103]) P.push({ a: polar(r, a), b: polar(r, a), kind: "colourful", w: 1 });
    for (const r of [60, 135, 190]) P.push({ a: polar(r, a), b: polar(r, a), kind: "plain", w: 0.6 });
  }
  return P;
}

// ------------------------------------------------------------------ ellipse

type Ellipse = { cx: number; cy: number; a: number; b: number; angle: number };

/** Least-squares conic through points (centred), converted to an ellipse. */
export function fitEllipse(pts: Point[]): Ellipse | null {
  if (pts.length < 6) return null;
  const mx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const my = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  const sc = pts.reduce((s, p) => s + Math.hypot(p.x - mx, p.y - my), 0) / pts.length || 1;
  // A x² + B xy + C y² + D x + E y = 1 in normalised coordinates
  const M = Array.from({ length: 5 }, () => new Array(5).fill(0));
  const v = new Array(5).fill(0);
  for (const p of pts) {
    const x = (p.x - mx) / sc, y = (p.y - my) / sc;
    const r = [x * x, x * y, y * y, x, y];
    for (let i = 0; i < 5; i++) {
      v[i] += r[i];
      for (let j = 0; j < 5; j++) M[i][j] += r[i] * r[j];
    }
  }
  let sol: number[];
  try {
    sol = solve(M, v);
  } catch {
    return null;
  }
  const [A, B, C, D, E] = sol;
  const F = -1;
  const det = 4 * A * C - B * B;
  if (det <= 0) return null; // not an ellipse
  const x0 = (B * E - 2 * C * D) / det;
  const y0 = (B * D - 2 * A * E) / det;
  const Fc = A * x0 * x0 + B * x0 * y0 + C * y0 * y0 + D * x0 + E * y0 + F;
  const angle = 0.5 * Math.atan2(B, A - C);
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const Ap = A * cos * cos + B * cos * sin + C * sin * sin;
  const Cp = A * sin * sin - B * cos * sin + C * cos * cos;
  if (-Fc / Ap <= 0 || -Fc / Cp <= 0) return null;
  const a = Math.sqrt(-Fc / Ap) * sc;
  const b = Math.sqrt(-Fc / Cp) * sc;
  return { cx: x0 * sc + mx, cy: y0 * sc + my, a, b, angle };
}

function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) throw new Error("singular");
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((r, i) => r[n] / r[i]);
}

/** 1 = red (rings, bull), 2 = green (rings, outer bull), by hue and saturation. */
export function classifyColours(img: RGBAImage): Uint8Array {
  const { width: w, height: h, data } = img;
  const cls = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mx < 30) continue;
    const sat = (mx - mn) / mx;
    if (sat < 0.25) continue;
    let hue: number;
    const d = mx - mn;
    if (mx === r) hue = 60 * (((g - b) / d) % 6);
    else if (mx === g) hue = 60 * ((b - r) / d + 2);
    else hue = 60 * ((r - g) / d + 4);
    if (hue < 0) hue += 360;
    if ((hue <= 17 || hue >= 335) && sat >= 0.35) cls[i] = 1;
    else if (hue >= 90 && hue <= 175 && sat >= 0.3) cls[i] = 2;
  }
  return cls;
}

/** Square dilation via an integral image: out[i] = 1 if any mask pixel within `r`. */
function dilateMask(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const I = new Int32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += mask[y * w + x] ? 1 : 0;
      I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row;
    }
  }
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const sum = I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0];
      if (sum > 0) out[y * w + x] = 1;
    }
  }
  return out;
}

type Blob = { red: number; green: number; pix: number[] };

function blobs(cls: Uint8Array, w: number, h: number, growRadius: number): Blob[] {
  const grow = dilateMask(cls, w, h, growRadius);
  const label = new Int32Array(w * h).fill(-1);
  const out: Blob[] = [];
  const stack: number[] = [];
  for (let s = 0; s < w * h; s++) {
    if (!grow[s] || label[s] >= 0) continue;
    const comp: Blob = { red: 0, green: 0, pix: [] };
    const nl = out.length;
    label[s] = nl;
    stack.push(s);
    while (stack.length) {
      const i = stack.pop()!;
      if (cls[i]) {
        comp.pix.push(i);
        if (cls[i] === 1) comp.red++;
        else comp.green++;
      }
      const x = i % w, y = (i / w) | 0;
      if (x > 0 && grow[i - 1] && label[i - 1] < 0) {
        label[i - 1] = nl;
        stack.push(i - 1);
      }
      if (x < w - 1 && grow[i + 1] && label[i + 1] < 0) {
        label[i + 1] = nl;
        stack.push(i + 1);
      }
      if (y > 0 && grow[i - w] && label[i - w] < 0) {
        label[i - w] = nl;
        stack.push(i - w);
      }
      if (y < h - 1 && grow[i + w] && label[i + w] < 0) {
        label[i + w] = nl;
        stack.push(i + w);
      }
    }
    out.push(comp);
  }
  return out;
}

function outlineOf(b: Blob, w: number): Point[] {
  let cx = 0, cy = 0;
  for (const i of b.pix) {
    cx += i % w;
    cy += (i / w) | 0;
  }
  cx /= b.pix.length;
  cy /= b.pix.length;
  const bins = 90;
  const far = new Array(bins).fill(0);
  const farPt: (Point | null)[] = new Array(bins).fill(null);
  for (const i of b.pix) {
    const x = (i % w) + 0.5, y = ((i / w) | 0) + 0.5;
    const d = Math.hypot(x - cx, y - cy);
    const k = Math.floor(((Math.atan2(y - cy, x - cx) + Math.PI) / (2 * Math.PI)) * bins) % bins;
    if (d > far[k]) {
      far[k] = d;
      farPt[k] = { x, y };
    }
  }
  return farPt.filter((p): p is Point => p !== null);
}

/**
 * How much a blob looks like dartboard rings: red and green alternate many
 * times around its centre (40 times for the double ring).
 */
function ringLikeness(b: Blob, cls: Uint8Array, w: number): number {
  let cx = 0, cy = 0;
  for (const i of b.pix) {
    cx += i % w;
    cy += (i / w) | 0;
  }
  cx /= b.pix.length;
  cy /= b.pix.length;
  const bins = 120;
  const red = new Float32Array(bins), green = new Float32Array(bins);
  for (const i of b.pix) {
    const a = Math.atan2(((i / w) | 0) - cy, (i % w) - cx);
    const k = Math.floor(((a + Math.PI) / (2 * Math.PI)) * bins) % bins;
    if (cls[i] === 1) red[k]++;
    else green[k]++;
  }
  let prev = 0, changes = 0;
  for (let k = 0; k < bins; k++) {
    const c = red[k] > green[k] ? 1 : green[k] > red[k] ? 2 : 0;
    if (c && prev && c !== prev) changes++;
    if (c) prev = c;
  }
  return Math.min(changes, 40) * Math.sqrt(Math.min(b.red, b.green));
}

/** Red blobs ringed by green: the bull. Returns centres, best first. */
function findBulls(cls: Uint8Array, w: number, h: number): Point[] {
  const red = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) if (cls[i] === 1) red[i] = 1;
  const cands: { p: Point; score: number }[] = [];
  for (const b of blobs(red, w, h, 0)) {
    const n = b.pix.length;
    if (n < 2 || n > 0.003 * w * h) continue;
    let cx = 0, cy = 0;
    for (const i of b.pix) {
      cx += (i % w) + 0.5;
      cy += ((i / w) | 0) + 0.5;
    }
    cx /= n;
    cy /= n;
    const r = Math.sqrt(n / Math.PI);
    let g = 0, tot = 0;
    for (let k = 0; k < 24; k++) {
      const a = (k * Math.PI) / 12;
      for (const f of [1.7, 2.1]) {
        const x = Math.floor(cx + Math.cos(a) * (r * f + 0.7)), y = Math.floor(cy + Math.sin(a) * (r * f + 0.7));
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        tot++;
        if (cls[y * w + x] === 2) g++;
      }
    }
    if (tot && g / tot > 0.5) cands.push({ p: { x: cx, y: cy }, score: (g / tot) * Math.sqrt(n) });
  }
  return cands.sort((a, b) => b.score - a.score).slice(0, 3).map((c) => c.p);
}

/**
 * Outer edge of the double ring, seen from the bull: along rays the coloured
 * bands are bull, treble ring, double ring (and maybe a coloured surround).
 */
function doubleRingFromBull(cls: Uint8Array, w: number, h: number, bull: Point): Point[] {
  const out: Point[] = [];
  const maxR = 0.7 * Math.max(w, h);
  for (let k = 0; k < 120; k++) {
    const a = (k * 2 * Math.PI) / 120;
    const dx = Math.cos(a), dy = Math.sin(a);
    const bands: [number, number][] = [];
    let start = -1, last = -10;
    for (let t = 0; t < maxR; t += 0.5) {
      const x = Math.floor(bull.x + dx * t), y = Math.floor(bull.y + dy * t);
      if (x < 0 || y < 0 || x >= w || y >= h) break;
      if (cls[y * w + x]) {
        if (start < 0 || t - last > 1.6) {
          if (start >= 0) bands.push([start, last]);
          start = t;
        }
        last = t;
      }
    }
    if (start >= 0) bands.push([start, last]);
    // drop the bull band
    const rest = bands.filter((b) => b[0] > 1.0 || b[1] > 6);
    if (rest.length && rest[0][0] <= 1.0) rest.shift();
    for (let i = 0; i + 1 < rest.length; i++) {
      const tr = rest[i], db = rest[i + 1];
      const ratio = db[1] / tr[1];
      const wt = tr[1] - tr[0], wd = db[1] - db[0];
      if (ratio > 1.35 && ratio < 1.95 && wd < 2.5 * wt + 3 && wt < 2.5 * wd + 3) {
        out.push({ x: bull.x + dx * (db[1] + 0.5), y: bull.y + dy * (db[1] + 0.5) });
        break;
      }
    }
  }
  return out;
}

/**
 * Candidate outlines of the board's coloured rings. Two views of the picture:
 * all red/green pixels, and only red/green pixels next to the other colour
 * (the rings alternate every segment; a red or green surround, wall or
 * object does not).
 */
export function findBoardOutlines(img: RGBAImage): Point[][] {
  const { width: w, height: h } = img;
  const cls = classifyColours(img);
  const n = w * h;
  const k = Math.max(2, Math.round(0.02 * Math.max(w, h)));
  const red = new Uint8Array(n), green = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (cls[i] === 1) red[i] = 1;
    else if (cls[i] === 2) green[i] = 1;
  }
  const nearRed = dilateMask(red, w, h, k), nearGreen = dilateMask(green, w, h, k);
  const mixed = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if ((cls[i] === 1 && nearGreen[i]) || (cls[i] === 2 && nearRed[i])) mixed[i] = cls[i];
  }
  const grow = Math.max(1, Math.round(Math.max(w, h) / 160));
  const outlines: Point[][] = [];
  for (const bull of findBulls(cls, w, h)) {
    const ring = doubleRingFromBull(cls, w, h, bull);
    if (ring.length >= 30) outlines.push(ring);
  }
  for (const mask of [mixed, cls]) {
    const bl = blobs(mask, w, h, grow)
      .filter((b) => Math.min(b.red, b.green) >= 30)
      .map((b) => ({ b, rank: ringLikeness(b, mask, w) }))
      .sort((a, b) => b.rank - a.rank)
      .slice(0, 3)
      .map((x) => x.b);
    for (const b of bl) outlines.push(outlineOf(b, w));
  }
  return outlines;
}

/** Ellipse fit with a few rounds of dropping outliers (darts, reflections). */
function robustEllipse(pts: Point[]): Ellipse | null {
  let cur = pts;
  let e = fitEllipse(cur);
  for (let it = 0; it < 3 && e; it++) {
    const res = cur.map((p) => ellipseResidual(e!, p));
    const sorted = [...res].sort((a, b) => a - b);
    const med = sorted[sorted.length >> 1];
    const keep = cur.filter((_, i) => res[i] <= Math.max(2.5 * med, 0.01));
    if (keep.length < 8 || keep.length === cur.length) break;
    cur = keep;
    e = fitEllipse(cur);
  }
  return e;
}

function ellipseResidual(e: Ellipse, p: Point): number {
  const c = Math.cos(-e.angle), s = Math.sin(-e.angle);
  const x = (p.x - e.cx) * c - (p.y - e.cy) * s;
  const y = (p.x - e.cx) * s + (p.y - e.cy) * c;
  return Math.abs(Math.hypot(x / e.a, y / e.b) - 1);
}

// ------------------------------------------------------------------ main

function homographyFromPoints(pts: Point[]): Mat3 {
  return computeHomography(calibrationBoardPoints(), pts);
}

/** 3x3 conic matrix of an ellipse (x^T C x = 0). */
function conicOf(e: Ellipse): number[][] {
  const c = Math.cos(e.angle), sn = Math.sin(e.angle);
  // rows of R(-angle) T(-centre)
  const RT = [
    [c, sn, -(c * e.cx + sn * e.cy)],
    [-sn, c, -(-sn * e.cx + c * e.cy)],
    [0, 0, 1],
  ];
  const D = [1 / (e.a * e.a), 1 / (e.b * e.b), -1];
  const C = [0, 1, 2].map(() => [0, 0, 0]);
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) {
      let v = 0;
      for (let k = 0; k < 3; k++) v += RT[k][i] * D[k] * RT[k][j];
      C[i][j] = v;
    }
  return C;
}

/**
 * Board-to-image homography from the image of a circle (the conic C, a circle
 * of radius `radiusMm` around the bull), the image of the bull `centre` and
 * the rotation `theta`. Perspective is fully modelled: the polar line of the
 * centre is the vanishing line of the board plane.
 */
export function homographyFromConic(C: number[][], centre: Point, radiusMm: number, theta: number): Mat3 | null {
  // translate so that the centre is the origin: C1 = T^T C T, T = [[1,0,cx],[0,1,cy],[0,0,1]]
  const T: Mat3 = [1, 0, centre.x, 0, 1, centre.y, 0, 0, 1];
  const C1 = congruence(C, T);
  // polar line of the origin: l = C1 (0,0,1)
  const l = [C1[0][2], C1[1][2], C1[2][2]];
  if (Math.abs(l[2]) < 1e-12) return null;
  const n1 = l[0] / l[2], n2 = l[1] / l[2];
  // Hp sends l to infinity; Hp^-1 = [[1,0,0],[0,1,0],[-n1,-n2,1]]
  const HpInv: Mat3 = [1, 0, 0, 0, 1, 0, -n1, -n2, 1];
  const C2 = congruence(C1, HpInv);
  // now an ellipse centred at the origin: x^T M x = -C2[2][2]
  const k = -C2[2][2];
  if (!(k > 0)) return null;
  const m00 = C2[0][0] / k, m01 = C2[0][1] / k, m11 = C2[1][1] / k;
  // M^-1/2 via eigen decomposition
  const tr = m00 + m11, det = m00 * m11 - m01 * m01;
  if (!(det > 0) || !(tr > 0)) return null;
  const disc = Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
  const l1 = tr / 2 + disc, l2 = tr / 2 - disc;
  if (!(l2 > 0)) return null;
  let vx = m01, vy = l1 - m00;
  if (Math.hypot(vx, vy) < 1e-12) {
    vx = 1;
    vy = 0;
  }
  const vn = Math.hypot(vx, vy);
  vx /= vn;
  vy /= vn;
  const s1 = 1 / Math.sqrt(l1), s2 = 1 / Math.sqrt(l2);
  // A = V diag(s1,s2) V^T, V = [[vx,-vy],[vy,vx]]
  const a00 = s1 * vx * vx + s2 * vy * vy;
  const a01 = (s1 - s2) * vx * vy;
  const a11 = s1 * vy * vy + s2 * vx * vx;
  const ct = Math.cos(theta), st = Math.sin(theta);
  // board (x, y up) -> unit circle: R(theta) (x, -y) / r
  const r00 = ct / radiusMm, r01 = st / radiusMm, r10 = st / radiusMm, r11 = -ct / radiusMm;
  const b00 = a00 * r00 + a01 * r10, b01 = a00 * r01 + a01 * r11;
  const b10 = a01 * r00 + a11 * r10, b11 = a01 * r01 + a11 * r11;
  // image = T * Hp^-1 * [B 0; 0 1]
  const B: Mat3 = [b00, b01, 0, b10, b11, 0, 0, 0, 1];
  return mul3(T, mul3(HpInv, B));
}

function congruence(C: number[][], H: Mat3): number[][] {
  // H^T C H
  const out = [0, 1, 2].map(() => [0, 0, 0]);
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) {
      let v = 0;
      for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) v += H[a * 3 + i] * C[a][b] * H[b * 3 + j];
      out[i][j] = v;
    }
  return out;
}

function pointsOf(H: Mat3): Point[] {
  return calibrationBoardPoints().map((p) => applyH(H, p));
}

/**
 * Pattern search over the four calibration points: single coordinates and
 * moves of the whole board (shift, scale, turn), which single coordinates
 * cannot do without passing through worse positions.
 */
function refine(s: Sampler, start: Point[], probes: Probe[], steps: number[], maxRounds = 40): { pts: Point[]; score: number } {
  let pts = start.map((p) => ({ ...p }));
  let best = safeScore(s, pts, probes);
  for (const step of steps) {
    for (let round = 0; round < maxRounds; round++) {
      const cx = pts.reduce((a, p) => a + p.x, 0) / 4, cy = pts.reduce((a, p) => a + p.y, 0) / 4;
      const rad = Math.max(1, ...pts.map((p) => Math.hypot(p.x - cx, p.y - cy)));
      const moves: ((q: Point[]) => Point[])[] = [];
      for (let k = 0; k < 8; k++)
        for (const dir of [1, -1])
          moves.push((q) => q.map((p, i) => (i === k >> 1 ? (k % 2 === 0 ? { x: p.x + dir * step, y: p.y } : { x: p.x, y: p.y + dir * step }) : p)));
      for (const dir of [1, -1]) {
        moves.push((q) => q.map((p) => ({ x: p.x + dir * step, y: p.y })));
        moves.push((q) => q.map((p) => ({ x: p.x, y: p.y + dir * step })));
        const f = 1 + (dir * step) / rad;
        moves.push((q) => q.map((p) => ({ x: cx + (p.x - cx) * f, y: cy + (p.y - cy) * f })));
        const t = (dir * step) / rad, c = Math.cos(t), sn = Math.sin(t);
        moves.push((q) => q.map((p) => ({ x: cx + c * (p.x - cx) - sn * (p.y - cy), y: cy + sn * (p.x - cx) + c * (p.y - cy) })));
      }
      let improved = false;
      for (const m of moves) {
        const trial = m(pts);
        const sc = safeScore(s, trial, probes);
        if (sc > best + 1e-6) {
          best = sc;
          pts = trial;
          improved = true;
        }
      }
      if (!improved) break;
    }
  }
  return { pts, score: best };
}

function safeScore(s: Sampler, pts: Point[], probes: Probe[]): number {
  try {
    return score(s, homographyFromPoints(pts), probes);
  } catch {
    return -1;
  }
}

export function autoCalibrate(frame: RGBAImage): AutoCalibResult | null {
  // 1. coarse picture for finding the board
  const factor = Math.max(1, Math.round(Math.max(frame.width, frame.height) / 480));
  const small = factor > 1 ? downsample(frame, factor) : frame;
  const sBlur = toSampler(small, 2);
  const sSmall = toSampler(small, 1);
  const sFull = toSampler(frame, 1);
  const fine = buildProbes(true);
  let best: { pts: Point[]; score: number; ell: Ellipse } | null = null;
  const tried: Ellipse[] = [];
  for (const outline of findBoardOutlines(small)) {
    const ell = robustEllipse(outline);
    if (!ell) continue;
    // skip near-duplicates of an ellipse already tried
    if (tried.some((t) => Math.hypot(t.cx - ell.cx, t.cy - ell.cy) < 0.05 * t.a && Math.abs(t.a - ell.a) < 0.05 * t.a && Math.abs(t.b - ell.b) < 0.05 * t.b)) continue;
    tried.push(ell);
    if (DEBUG) console.log("ellipse", ell, "factor", factor, "outline", outline.length);
    const sm = solveFromEllipse(ell, sBlur, sSmall);
    if (!sm) continue;
    const startFull = sm.pts.map((p) => ({ x: p.x * factor, y: p.y * factor }));
    const rf = refine(sFull, startFull, fine, [2 * factor, factor, factor / 2, factor / 4].filter((v) => v >= 0.2));
    if (DEBUG) console.log("  -> fine score", rf.score);
    if (!best || rf.score > best.score) best = { ...rf, ell };
    if (rf.score > 0.2) break; // clearly found
  }
  if (!best) return null;
  const rf = best;
  const ell = best.ell;

  // 4. turn by multiples of 36° so that the 20 points up in the picture
  const H = homographyFromPoints(rf.pts);
  const centre = applyH(H, { x: 0, y: 0 });
  let bestK = 0, bestUp = -Infinity;
  for (let k = 0; k < 10; k++) {
    const p20 = applyH(H, polar(100, 90 + 36 * k));
    const up = -(p20.y - centre.y) / Math.hypot(p20.x - centre.x, p20.y - centre.y);
    if (up > bestUp) {
      bestUp = up;
      bestK = k;
    }
  }
  const points = rotatePoints(H, bestK * 36);
  const quality = Math.max(0, Math.min(1, rf.score / 0.25));

  // 5. picture checks
  const checks: PictureCheck[] = [];
  const bright = meanBrightness(frame, H);
  checks.push(
    bright < 60
      ? { label: "Licht", ok: false, text: "Zu dunkel. Mehr Licht auf die Scheibe." }
      : bright > 235
        ? { label: "Licht", ok: false, text: "Überbelichtet. Licht nicht direkt in die Kamera richten." }
        : { label: "Licht", ok: true, text: "Gut" },
  );
  const diam = Math.max(...points.map((p) => Math.hypot(p.x - centre.x, p.y - centre.y))) * 2;
  const rel = diam / Math.min(frame.width, frame.height);
  checks.push(
    rel < 0.35
      ? { label: "Abstand", ok: false, text: "Scheibe zu klein im Bild. Handy näher heran." }
      : { label: "Abstand", ok: true, text: "Gut" },
  );
  const ratio = Math.min(ell.a, ell.b) / Math.max(ell.a, ell.b);
  checks.push(
    ratio < 0.5
      ? { label: "Winkel", ok: false, text: "Sehr flacher Winkel. Handy etwas mehr vor die Scheibe." }
      : { label: "Winkel", ok: true, text: "Gut" },
  );
  checks.push(
    quality < GOOD_QUALITY
      ? { label: "Felder", ok: false, text: "Unsicher erkannt. Bitte prüfen, ob die grünen Linien auf den Drähten liegen." }
      : { label: "Felder", ok: true, text: "Erkannt" },
  );
  const warnings = checks.filter((c) => !c.ok).map((c) => `${c.label}: ${c.text}`);
  return { points, quality, checks, warnings };
}


function solveFromEllipse(ell: Ellipse, sBlur: Sampler, sSmall: Sampler): { pts: Point[]; score: number } | null {
  // 2. The ellipse is the image of a circle around the bull. Together with
  // the (unknown) image of the bull it fixes the perspective. Search the bull
  // position and the circle's real size (the outline may be a coloured
  // surround instead of the double ring), first ignoring the rotation.
  const C = conicOf(ell);
  const ringProbes = rotationFreeProbes();
  const minAxis = Math.min(ell.a, ell.b);
  type Hyp = { cx: number; cy: number; r: number; theta: number; score: number };
  const hyps: Hyp[] = [];
  for (const r of [170, 176, 200, 230, 265, 305, 350, 400, 460]) {
    for (let i = -6; i <= 6; i++)
      for (let j = -6; j <= 6; j++) {
        const cx = ell.cx + i * 0.05 * minAxis, cy = ell.cy + j * 0.05 * minAxis;
        const H = homographyFromConic(C, { x: cx, y: cy }, r, 0);
        if (!H) continue;
        hyps.push({ cx, cy, r, theta: 0, score: score(sBlur, H, ringProbes) });
      }
  }
  hyps.sort((a, b) => b.score - a.score);
  // then the rotation, with the colour pattern
  const coarse = buildProbes(false);
  const hScore = (h: Hyp) => {
    const H = homographyFromConic(C, { x: h.cx, y: h.cy }, h.r, h.theta);
    return H ? score(sBlur, H, coarse) : -1;
  };
  const oriented: Hyp[] = [];
  for (const h0 of hyps.slice(0, 4)) {
    for (let k = 0; k < 20; k++) {
      const h = { ...h0, theta: (k * 18 * Math.PI) / 180 };
      h.score = hScore(h);
      oriented.push(h);
    }
  }
  oriented.sort((a, b) => b.score - a.score);
  // continuous refinement of bull position, size and rotation
  let bestHyp: Hyp | null = null;
  for (const h0 of oriented.slice(0, 3)) {
    let h = { ...h0 };
    const steps = [0.025 * minAxis, 0.01 * minAxis, 0.004 * minAxis];
    for (const st of steps) {
      for (let round = 0; round < 20; round++) {
        let improved = false;
        const deltas: Partial<Hyp>[] = [
          { cx: st }, { cx: -st }, { cy: st }, { cy: -st },
          { r: (h.r * st) / minAxis }, { r: (-h.r * st) / minAxis },
          { theta: st / minAxis }, { theta: -st / minAxis },
        ];
        for (const d of deltas) {
          const t: Hyp = { ...h, cx: h.cx + (d.cx ?? 0), cy: h.cy + (d.cy ?? 0), r: h.r + (d.r ?? 0), theta: h.theta + (d.theta ?? 0), score: 0 };
          t.score = hScore(t);
          if (t.score > h.score + 1e-6) {
            h = t;
            improved = true;
          }
        }
        if (!improved) break;
      }
    }
    if (!bestHyp || h.score > bestHyp.score) bestHyp = h;
  }
  if (!bestHyp) return null;
  const H0 = homographyFromConic(C, { x: bestHyp.cx, y: bestHyp.cy }, bestHyp.r, bestHyp.theta);
  if (!H0) return null;
  if (DEBUG) console.log("hyp", bestHyp.score);
  return refine(sSmall, pointsOf(H0), coarse, [1, 0.5]);
}

/** Calibration points of the same board turned by `deg` (board stays where it is in the picture). */
export function rotatePoints(H: Mat3, deg: number): Point[] {
  return calibrationBoardPoints().map((p) => {
    const t = (deg * Math.PI) / 180;
    return applyH(H, { x: p.x * Math.cos(t) - p.y * Math.sin(t), y: p.x * Math.sin(t) + p.y * Math.cos(t) });
  });
}

function meanBrightness(img: RGBAImage, H: Mat3): number {
  let s = 0, n = 0;
  const c = [0, 0, 0];
  for (let r = 20; r < RADII.doubleOuter; r += 25)
    for (let a = 0; a < 360; a += 15) {
      const p = applyH(H, polar(r, a));
      const x = Math.round(p.x), y = Math.round(p.y);
      if (x < 0 || y < 0 || x >= img.width || y >= img.height) continue;
      const i = (y * img.width + x) * 4;
      c[0] = img.data[i];
      c[1] = img.data[i + 1];
      c[2] = img.data[i + 2];
      s += Math.max(c[0], c[1], c[2]);
      n++;
    }
  return n ? s / n : 0;
}
