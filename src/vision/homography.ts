import type { Point } from "./board";

/** Row-major 3x3 matrix. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

export function applyH(h: Mat3, p: Point): Point {
  const w = h[6] * p.x + h[7] * p.y + h[8];
  return { x: (h[0] * p.x + h[1] * p.y + h[2]) / w, y: (h[3] * p.x + h[4] * p.y + h[5]) / w };
}

export function mul3(a: Mat3, b: Mat3): Mat3 {
  const r = new Array(9).fill(0) as Mat3;
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) {
      let s = 0;
      for (let k = 0; k < 3; k++) s += a[i * 3 + k] * b[k * 3 + j];
      r[i * 3 + j] = s;
    }
  return r;
}

export function invert3(m: Mat3): Mat3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) throw new Error("Matrix ist nicht invertierbar");
  const inv: Mat3 = [
    A, -(b * i - c * h), b * f - c * e,
    B, a * i - c * g, -(a * f - c * d),
    C, -(a * h - b * g), a * e - b * d,
  ];
  return inv.map((x) => x / det) as Mat3;
}

export function normalizeH(h: Mat3): Mat3 {
  const s = h[8] !== 0 ? h[8] : 1;
  return h.map((x) => x / s) as Mat3;
}

/** Similarity transform that moves the centroid to 0 and scales the mean distance to sqrt(2). */
function normalizer(pts: Point[]): Mat3 {
  const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  const d = pts.reduce((s, p) => s + Math.hypot(p.x - cx, p.y - cy), 0) / pts.length || 1;
  const k = Math.SQRT2 / d;
  return [k, 0, -k * cx, 0, k, -k * cy, 0, 0, 1];
}

/** Solve A x = b with partial pivoting. A is n x n (row-major arrays). */
export function solveLinear(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    if (Math.abs(M[piv][col]) < 1e-12) throw new Error("Gleichungssystem ist singulär");
    [M[col], M[piv]] = [M[piv], M[col]];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col] / M[col][col];
      if (f === 0) continue;
      for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

/**
 * Homography mapping src[i] -> dst[i]. Needs at least 4 point pairs; with more
 * it is a least-squares fit (h33 fixed to 1, normalised DLT).
 */
export function computeHomography(src: Point[], dst: Point[]): Mat3 {
  if (src.length !== dst.length || src.length < 4) throw new Error("Mindestens 4 Punktpaare nötig");
  const Ts = normalizer(src);
  const Td = normalizer(dst);
  const s = src.map((p) => applyH(Ts, p));
  const d = dst.map((p) => applyH(Td, p));
  const rows: number[][] = [];
  const rhs: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const { x, y } = s[i];
    const { x: u, y: v } = d[i];
    rows.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    rhs.push(u);
    rows.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    rhs.push(v);
  }
  let h: number[];
  if (rows.length === 8) {
    h = solveLinear(rows, rhs);
  } else {
    const AtA = Array.from({ length: 8 }, (_, i) => Array.from({ length: 8 }, (_, j) => rows.reduce((acc, r) => acc + r[i] * r[j], 0)));
    const Atb = Array.from({ length: 8 }, (_, i) => rows.reduce((acc, r, k) => acc + r[i] * rhs[k], 0));
    h = solveLinear(AtA, Atb);
  }
  const Hn: Mat3 = [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
  return normalizeH(mul3(invert3(Td), mul3(Hn, Ts)));
}

/** Scale image coordinates: H' maps the same board points into an image scaled by (sx, sy). */
export function scaleImageSide(h: Mat3, sx: number, sy: number): Mat3 {
  return mul3([sx, 0, 0, 0, sy, 0, 0, 0, 1], h);
}
