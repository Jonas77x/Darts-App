import { distanceToWire, RADII, segmentIndexAtAngle } from "./board";
import { canonicalToBoard, type CanonicalView } from "./calibration";
import type { RGBAImage } from "./image";

/**
 * What the empty board looks like, field by field: every canonical pixel gets
 * its field from the geometry, and every field gets its typical colour from a
 * picture of the board. With that we can tell which of two pictures shows the bare
 * board at some spot, e.g. a dart that was already in the board when the
 * station started and has now been pulled.
 */

/** Number of field ids: 20 segments x 4 fields, 2 bulls, plus 0 = unknown. */
const FIELDS = 1 + 80 + 2;
const cache = new Map<string, Uint8Array>();

/**
 * Field id of every canonical pixel: 0 near a wire or outside the scoring
 * area, otherwise one id per field (inner single, treble, outer single,
 * double of each segment, the two bulls).
 */
export function fieldClasses(view: CanonicalView): Uint8Array {
  const key = `${view.size}/${view.radiusMm}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const n = view.size;
  const out = new Uint8Array(n * n);
  for (let v = 0; v < n; v++)
    for (let u = 0; u < n; u++) {
      const p = canonicalToBoard(view, u + 0.5, v + 0.5);
      const r = Math.hypot(p.x, p.y);
      const seg = segmentIndexAtAngle((Math.atan2(p.y, p.x) * 180) / Math.PI);
      // The number ring (white digits on black) is too patchy to tell a dart
      // from bare board by colour: leave it out.
      if (r > RADII.doubleOuter) continue;
      if (distanceToWire(p) < 1.6) continue;
      if (r <= RADII.innerBull) out[v * n + u] = 82;
      else if (r <= RADII.outerBull) out[v * n + u] = 81;
      else {
        const f = r <= RADII.trebleInner ? 0 : r <= RADII.trebleOuter ? 1 : r <= RADII.doubleInner ? 2 : 3;
        out[v * n + u] = 1 + seg * 4 + f;
      }
    }
  cache.set(key, out);
  return out;
}

export type BoardColours = Float32Array; // per field id: RGB

/** Median colour of each field in the given picture (a dart covers too little of a field to matter). */
export function boardColours(img: RGBAImage, classes: Uint8Array): BoardColours {
  const hists = Array.from({ length: FIELDS * 3 }, () => new Int32Array(256));
  const counts = new Int32Array(FIELDS);
  const d = img.data;
  for (let i = 0; i < classes.length; i++) {
    const c = classes[i];
    if (!c || d[i * 4 + 3] === 0) continue;
    counts[c]++;
    hists[c * 3][d[i * 4]]++;
    hists[c * 3 + 1][d[i * 4 + 1]]++;
    hists[c * 3 + 2][d[i * 4 + 2]]++;
  }
  const out = new Float32Array(FIELDS * 3);
  for (let c = 1; c < FIELDS; c++)
    for (let ch = 0; ch < 3; ch++) {
      const h = hists[c * 3 + ch];
      let acc = 0;
      for (let k = 0; k < 256; k++) {
        acc += h[k];
        if (acc >= counts[c] / 2) {
          out[c * 3 + ch] = k;
          break;
        }
      }
    }
  return out;
}

/**
 * True if, over the given pixels, `now` looks clearly more like the bare
 * board than `ref` does: something that was in the reference picture is gone.
 */
export function revealsBoard(pixels: Int32Array, now: RGBAImage, ref: RGBAImage, classes: Uint8Array, colours: BoardColours): boolean {
  let known = 0, better = 0;
  for (let k = 0; k < pixels.length; k++) {
    const i = pixels[k];
    const c = classes[i];
    if (!c) continue;
    known++;
    const o = i * 4, q = c * 3;
    const dn = Math.abs(now.data[o] - colours[q]) + Math.abs(now.data[o + 1] - colours[q + 1]) + Math.abs(now.data[o + 2] - colours[q + 2]);
    const dr = Math.abs(ref.data[o] - colours[q]) + Math.abs(ref.data[o + 1] - colours[q + 1]) + Math.abs(ref.data[o + 2] - colours[q + 2]);
    // the reference must clearly not show the bare field there
    if (dr > 60 && dn + 30 < dr) better++;
  }
  return known >= 20 && better >= 0.6 * known;
}
