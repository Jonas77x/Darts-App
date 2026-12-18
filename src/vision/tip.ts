import type { Point } from "./board";
import type { Component } from "./diff";

/**
 * Classical tip localisation in the top-down (canonical) view.
 *
 * Geometry: a point of the dart at height h above the board is seen at
 *   p + (p - F) * h / (H - h)
 * where p is where the dart enters the board, F the camera's foot point and H
 * the camera's distance from the board. So in the top-down view every dart is
 * smeared along the ray from F through its tip, away from F, and the tip is
 * the end of that smear nearest to F. Shadows usually do not lie on that ray,
 * which is how they get ignored.
 */
export type TipEstimate = {
  tip: Point;
  /** Unit vector along the dart, pointing from the tip towards the flight. */
  axis: Point;
  /** Length of the dart's image along the axis, in px. */
  length: number;
  /** Number of pixels that supported the chosen ray. */
  support: number;
};

const DEG = Math.PI / 180;
/** Systematic offset between the visible end of the point and the true entry point. */
export const POINT_SILHOUETTE_MM = 1.5;

function angleDiff(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

/**
 * Merge components that lie on (almost) the same ray from the foot point:
 * the parts of one dart (point, barrel, flight) often come apart in the
 * change mask because the thin shaft barely changes anything.
 */
export function groupAlongRays(comps: Component[], width: number, foot: Point, toleranceDeg = 2.5, maxGapPx = 120): Component[][] {
  const ranges = comps.map((c) => {
    const centre = Math.atan2(c.cy - foot.y, c.cx - foot.x);
    let lo = 0, hi = 0;
    let dmin = Infinity, dmax = 0;
    for (let k = 0; k < c.pixels.length; k++) {
      const i = c.pixels[k];
      const x = (i % width) + 0.5;
      const y = ((i / width) | 0) + 0.5;
      const d = angleDiff(Math.atan2(y - foot.y, x - foot.x), centre);
      if (d < lo) lo = d;
      if (d > hi) hi = d;
      const dist = Math.hypot(x - foot.x, y - foot.y);
      if (dist < dmin) dmin = dist;
      if (dist > dmax) dmax = dist;
    }
    return { centre, lo: centre + lo, hi: centre + hi, dmin, dmax };
  });
  const parent = comps.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const tol = toleranceDeg * DEG;
  for (let i = 0; i < comps.length; i++)
    for (let j = i + 1; j < comps.length; j++) {
      const a = ranges[i], b = ranges[j];
      // overlapping angular intervals (with tolerance)
      const off = angleDiff(b.centre, a.centre);
      const bLo = a.centre + off + (b.lo - b.centre);
      const bHi = a.centre + off + (b.hi - b.centre);
      const radialGap = Math.max(0, Math.max(a.dmin, b.dmin) - Math.min(a.dmax, b.dmax));
      if (bLo - tol <= a.hi && bHi + tol >= a.lo && radialGap <= maxGapPx) parent[find(j)] = find(i);
    }
  const groups = new Map<number, Component[]>();
  comps.forEach((c, i) => {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r)!.push(c);
  });
  return [...groups.values()];
}

export function mergeComponents(group: Component[]): Component {
  if (group.length === 1) return group[0];
  const pixels = Int32Array.from(group.flatMap((c) => Array.from(c.pixels)));
  const area = pixels.length;
  return {
    pixels,
    area,
    minX: Math.min(...group.map((c) => c.minX)),
    minY: Math.min(...group.map((c) => c.minY)),
    maxX: Math.max(...group.map((c) => c.maxX)),
    maxY: Math.max(...group.map((c) => c.maxY)),
    cx: group.reduce((s, c) => s + c.cx * c.area, 0) / area,
    cy: group.reduce((s, c) => s + c.cy * c.area, 0) / area,
  };
}

export function estimateTip(
  comp: Component,
  width: number,
  strength: Float32Array,
  foot: Point,
  threshold: number,
  pxPerMm = 1.2,
  raw?: Float32Array,
  weakThreshold?: number,
): TipEstimate {
  const n = comp.pixels.length;
  const xs = new Float32Array(n);
  const ys = new Float32Array(n);
  const ws = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const i = comp.pixels[k];
    xs[k] = (i % width) + 0.5;
    ys[k] = ((i / width) | 0) + 0.5;
    ws[k] = Math.min(strength[i], 4 * threshold);
  }
  // 1. Direction away from the camera foot point at the region's centre.
  let ux = comp.cx + 0.5 - foot.x;
  let uy = comp.cy + 0.5 - foot.y;
  const un = Math.hypot(ux, uy) || 1;
  ux /= un;
  uy /= un;

  // 2. RANSAC line through the dart: point, barrel, shaft and the flight's
  // centre line are collinear; shadows and flight fins are not. Darts are
  // tilted, so the line may deviate from the pure ray from F.
  const band = Math.max(1.5, 2.5 * pxPerMm);
  const rng = mulberry32(n * 2654435761 + Math.round(comp.cx * 31 + comp.cy));
  const sampleIdx: number[] = [];
  const step = Math.max(1, Math.floor(n / 1500));
  for (let k = 0; k < n; k += step) sampleIdx.push(k);
  let bestScore = -1;
  let dirX = ux, dirY = uy;
  let mx = comp.cx + 0.5, my = comp.cy + 0.5;
  const minSep = 8 * pxPerMm;
  const iterations = n < 3 ? 0 : 250;
  const scoreLine = (px: number, py: number, dx: number, dy: number) => {
    let sc = 0;
    for (const k of sampleIdx) {
      const perp = Math.abs(-dy * (xs[k] - px) + dx * (ys[k] - py));
      if (perp < band) sc += ws[k] * (1 - perp / band / 2);
    }
    return sc;
  };
  // the pure radial line through the weighted centre is always a candidate
  bestScore = scoreLine(mx, my, ux, uy);
  for (let it = 0; it < iterations; it++) {
    const a = sampleIdx[Math.floor(rng() * sampleIdx.length)];
    const b = sampleIdx[Math.floor(rng() * sampleIdx.length)];
    const dx = xs[b] - xs[a], dy = ys[b] - ys[a];
    const len = Math.hypot(dx, dy);
    if (len < minSep) continue;
    const lx = dx / len, ly = dy / len;
    if (Math.abs(lx * ux + ly * uy) < Math.cos(35 * DEG)) continue;
    const sc = scoreLine(xs[a], ys[a], lx, ly);
    if (sc > bestScore) {
      bestScore = sc;
      mx = xs[a];
      my = ys[a];
      dirX = lx;
      dirY = ly;
    }
  }
  // refine with weighted PCA of the inliers
  {
    let sw = 0, cx0 = 0, cy0 = 0;
    for (let k = 0; k < n; k++) {
      const perp = Math.abs(-dirY * (xs[k] - mx) + dirX * (ys[k] - my));
      if (perp >= band) continue;
      sw += ws[k];
      cx0 += ws[k] * xs[k];
      cy0 += ws[k] * ys[k];
    }
    if (sw > 0) {
      cx0 /= sw;
      cy0 /= sw;
      let sxx = 0, syy = 0, sxy = 0;
      for (let k = 0; k < n; k++) {
        const perp = Math.abs(-dirY * (xs[k] - mx) + dirX * (ys[k] - my));
        if (perp >= band) continue;
        const dx = xs[k] - cx0, dy = ys[k] - cy0;
        sxx += ws[k] * dx * dx;
        syy += ws[k] * dy * dy;
        sxy += ws[k] * dx * dy;
      }
      const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
      const lx = Math.cos(theta), ly = Math.sin(theta);
      if (Math.abs(lx * dirX + ly * dirY) > Math.cos(10 * DEG)) {
        dirX = lx;
        dirY = ly;
      }
      mx = cx0;
      my = cy0;
    }
  }
  if (dirX * ux + dirY * uy < 0) {
    dirX = -dirX;
    dirY = -dirY;
  }

  // 3. Near end along the line, among pixels close to the line.
  const perpTol = Math.max(2, 3 * pxPerMm);
  const along: number[] = [];
  let pmax = -Infinity;
  for (let k = 0; k < n; k++) {
    const dx = xs[k] - mx, dy = ys[k] - my;
    const perp = Math.abs(-dirY * dx + dirX * dy);
    if (perp > perpTol) continue;
    const a = dx * dirX + dy * dirY;
    along.push(a);
    if (a > pmax) pmax = a;
  }
  if (!along.length) {
    return { tip: { x: mx, y: my }, axis: { x: dirX, y: dirY }, length: 0, support: 0 };
  }
  along.sort((a, b) => a - b);
  // Ignore a few stray pixels at the very end.
  const lowEnd = along[Math.min(along.length - 1, Math.min(2, Math.floor(along.length * 0.005)))];
  let tipX = mx + dirX * lowEnd;
  let tipY = my + dirY * lowEnd;

  // Snap sideways to the centre of the pixels near the end.
  let cx = 0, cw = 0;
  for (let k = 0; k < n; k++) {
    const dx = xs[k] - tipX, dy = ys[k] - tipY;
    const a = dx * dirX + dy * dirY;
    const perp = -dirY * dx + dirX * dy;
    if (a < -1 || a > 3 * pxPerMm || Math.abs(perp) > perpTol) continue;
    cx += ws[k] * perp;
    cw += ws[k];
  }
  if (cw > 0) {
    const off = cx / cw;
    tipX += -dirY * off;
    tipY += dirX * off;
  }

  // 4. The steel point is thin and often only faintly different from the
  // board: follow weak change in the unblurred difference further towards F.
  const ext = followPoint(raw ?? strength, width, tipX, tipY, dirX, dirY, weakThreshold ?? threshold * 0.45, Math.round(35 * pxPerMm));
  // The visible end of the point is its rounded silhouette, which reaches a
  // little past where the point enters the board (towards the camera).
  tipX = ext.x + dirX * POINT_SILHOUETTE_MM * pxPerMm;
  tipY = ext.y + dirY * POINT_SILHOUETTE_MM * pxPerMm;
  return { tip: { x: tipX, y: tipY }, axis: { x: dirX, y: dirY }, length: pmax - lowEnd + ext.steps, support: along.length };
}

/**
 * Walk from (x, y) against the dart direction while the difference image
 * still shows something in a narrow corridor. Small gaps are bridged; the
 * corridor may bend slightly (tilted point). Returns the last supported point.
 */
function followPoint(
  diff: Float32Array,
  width: number,
  x0: number,
  y0: number,
  dirX: number,
  dirY: number,
  threshold: number,
  maxSteps: number,
): { x: number; y: number; steps: number } {
  const height = diff.length / width;
  let x = x0, y = y0;
  let lastX = x0, lastY = y0, lastStep = 0;
  let gap = 0;
  for (let step = 1; step <= maxSteps; step++) {
    x -= dirX;
    y -= dirY;
    // best lateral offset in [-1.5, 1.5]
    let bestV = 0, bestO = 0;
    for (const o of [-1.5, -1, -0.5, 0, 0.5, 1, 1.5]) {
      const xx = Math.floor(x - dirY * o);
      const yy = Math.floor(y + dirX * o);
      if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
      const v = diff[yy * width + xx] * (1 - Math.abs(o) * 0.15);
      if (v > bestV) {
        bestV = v;
        bestO = o;
      }
    }
    if (bestV > threshold) {
      // recentre gently on the strongest response
      x += -dirY * bestO * 0.5;
      y += dirX * bestO * 0.5;
      lastX = x;
      lastY = y;
      lastStep = step;
      gap = 0;
    } else if (++gap > 2) {
      break;
    }
  }
  return { x: lastX, y: lastY, steps: lastStep };
}


function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
