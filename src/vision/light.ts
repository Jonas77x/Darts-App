import type { RGBAImage } from "./image";

/**
 * Did something land on the board, or did only the light on it change?
 *
 * The shiny clips of the number ring flare up when somebody walks past the
 * lamp. The picture gets much brighter there, but every edge stays where it
 * was and keeps its direction. A dart brings its own edges and covers the
 * old ones.
 */

/** Edges weaker than this (brightness steps over two pixels) are mostly noise. */
const EDGE = 10;
/** Very strong edges count no more than this, so that one wire does not decide alone. */
const STRONG = 30;
/** Edges that were weaker than this before are new. */
const FAINT = 4;
/** How far around the change edges are compared (px). */
const AROUND = 3;
/** So much edge (sum of weights) is needed to say anything at all. */
const ENOUGH = 300;

/** The edges must agree this well (1 = all the same). Real throws: darts reach at most 0.70, flares of the clips 0.78 to 0.95. */
export const SAME_EDGES = 0.76;

const luma = (d: RGBAImage["data"], i: number) => d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114;

/**
 * How well the edges in and around the given pixels point the same way in
 * both pictures: 1 if all of them are the same, 0 if they have nothing to do
 * with each other. 0 as well if there are hardly any edges to go by.
 */
export function sameEdges(before: RGBAImage, after: RGBAImage, pixels: Int32Array): number {
  const { width: w, height: h } = after;
  const a = before.data, b = after.data;
  const seen = new Set<number>();
  let sum = 0, weights = 0;
  for (const p of pixels) {
    const x = p % w, y = (p / w) | 0;
    for (let v = Math.max(1, y - AROUND); v <= Math.min(h - 2, y + AROUND); v++)
      for (let u = Math.max(1, x - AROUND); u <= Math.min(w - 2, x + AROUND); u++) {
        const i = v * w + u;
        if (seen.has(i)) continue;
        seen.add(i);
        // beyond the edge of the camera picture
        if ([i - 1, i + 1, i - w, i + w].some((j) => !a[j * 4 + 3] || !b[j * 4 + 3])) continue;
        const bx = luma(b, i + 1) - luma(b, i - 1), by = luma(b, i + w) - luma(b, i - w);
        const now = Math.hypot(bx, by);
        if (now <= EDGE) continue;
        const ax = luma(a, i + 1) - luma(a, i - 1), ay = luma(a, i + w) - luma(a, i - w);
        const old = Math.hypot(ax, ay);
        const weight = Math.min(now, STRONG);
        weights += weight;
        if (old >= FAINT) sum += (weight * (ax * bx + ay * by)) / (old * now);
      }
  }
  return weights < ENOUGH ? 0 : sum / weights;
}
