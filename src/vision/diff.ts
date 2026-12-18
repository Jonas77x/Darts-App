import { boxBlur, type RGBAImage } from "./image";

/**
 * Change detection between two canonical (top-down) board images.
 */

export type DiffResult = {
  width: number;
  height: number;
  /** Per-pixel change strength (0-255-ish), after compensating global brightness shifts, slightly blurred. */
  strength: Float32Array;
  /** Same without the blur: better for thin structures like the steel point. */
  raw: Float32Array;
  /** Estimated noise level of `raw`. */
  noise: number;
  /** 1 where the change looks like a shadow (same colour, just darker). Only with detectShadows. */
  shadow: Uint8Array | null;
  /** 1 where the change is significant. */
  mask: Uint8Array;
  /** Threshold that was used for `mask`. */
  threshold: number;
  /** Fraction of valid pixels that changed. */
  changedFraction: number;
  validCount: number;
};

export type DiffOptions = {
  /** Only pixels inside this circle (canonical px) are compared. */
  centre: { x: number; y: number };
  radius: number;
  /** Minimum absolute threshold. */
  minThreshold?: number;
  blurRadius?: number;
  /** Mark pixels that only got darker without changing colour (shadows). */
  detectShadows?: boolean;
};

function medianFromHistogram(hist: Int32Array, total: number, offset: number): number {
  let acc = 0;
  const half = total / 2;
  for (let i = 0; i < hist.length; i++) {
    acc += hist[i];
    if (acc >= half) return i - offset;
  }
  return 0;
}

export function diffImages(a: RGBAImage, b: RGBAImage, opts: DiffOptions): DiffResult {
  const { width: w, height: h } = a;
  if (b.width !== w || b.height !== h) throw new Error("Bildgrößen passen nicht zusammen");
  const valid = new Uint8Array(w * h);
  const r2 = opts.radius * opts.radius;
  let validCount = 0;
  // Global per-channel shift (exposure / white balance drift) via median of differences.
  const hists = [new Int32Array(511), new Int32Array(511), new Int32Array(511)];
  for (let y = 0; y < h; y++) {
    const dy = y + 0.5 - opts.centre.y;
    for (let x = 0; x < w; x++) {
      const dx = x + 0.5 - opts.centre.x;
      if (dx * dx + dy * dy > r2) continue;
      const i = y * w + x;
      const o = i * 4;
      if (a.data[o + 3] === 0 || b.data[o + 3] === 0) continue;
      valid[i] = 1;
      validCount++;
      hists[0][b.data[o] - a.data[o] + 255]++;
      hists[1][b.data[o + 1] - a.data[o + 1] + 255]++;
      hists[2][b.data[o + 2] - a.data[o + 2] + 255]++;
    }
  }
  const shift = hists.map((hh) => medianFromHistogram(hh, validCount, 255));
  const strength = new Float32Array(w * h);
  const shadow = opts.detectShadows ? new Uint8Array(w * h) : null;
  for (let i = 0; i < w * h; i++) {
    if (!valid[i]) continue;
    const o = i * 4;
    if (shadow) {
      const ar = a.data[o] + 1, ag = a.data[o + 1] + 1, ab = a.data[o + 2] + 1;
      const br = Math.max(1, b.data[o] - shift[0] + 1), bg = Math.max(1, b.data[o + 1] - shift[1] + 1), bb = Math.max(1, b.data[o + 2] - shift[2] + 1);
      const sa = ar + ag + ab;
      const sb = br + bg + bb;
      const ratio = sb / sa;
      if (sa > 90 && ratio > 0.35 && ratio < 0.93) {
        const dc = Math.max(Math.abs(br / sb - ar / sa), Math.abs(bg / sb - ag / sa), Math.abs(bb / sb - ab / sa));
        if (dc < 0.03) shadow[i] = 1;
      }
    }
    const dr = Math.abs(b.data[o] - a.data[o] - shift[0]);
    const dg = Math.abs(b.data[o + 1] - a.data[o + 1] - shift[1]);
    const db = Math.abs(b.data[o + 2] - a.data[o + 2] - shift[2]);
    // Mix of the largest channel change and the overall change: catches both
    // colour changes (dart on red field) and brightness changes (dark dart on cream).
    strength[i] = 0.6 * Math.max(dr, dg, db) + 0.4 * ((dr + dg + db) / 3);
  }
  const raw = strength.slice();
  boxBlur(strength, w, h, opts.blurRadius ?? 1);
  // Noise level: a low percentile of the strength, so that a large change
  // (a hand in front of the board) does not inflate it.
  const hist = new Int32Array(256);
  for (let i = 0; i < w * h; i++) if (valid[i]) hist[Math.min(255, strength[i] | 0)]++;
  let acc = 0;
  let noise = 0;
  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (acc >= validCount * 0.3) {
      noise = i;
      break;
    }
  }
  const threshold = Math.min(45, Math.max(opts.minThreshold ?? 22, noise * 3 + 8));
  const mask = new Uint8Array(w * h);
  let changed = 0;
  for (let i = 0; i < w * h; i++) {
    if (valid[i] && strength[i] > threshold) {
      mask[i] = 1;
      changed++;
    }
  }
  return { width: w, height: h, strength, raw, noise, shadow, mask, threshold, changedFraction: validCount ? changed / validCount : 0, validCount };
}

export type Component = {
  /** Pixel indices (y * width + x) of the original (undilated) mask. */
  pixels: Int32Array;
  area: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  cx: number;
  cy: number;
};

/** Binary dilation with a square structuring element. */
export function dilate(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  if (r <= 0) return mask.slice();
  const tmp = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    // two passes per row: left-to-right and right-to-left
    let last = -1e9;
    for (let x = 0; x < w; x++) {
      if (mask[y * w + x]) last = x;
      if (x - last <= r) tmp[y * w + x] = 1;
    }
    last = 1e9;
    for (let x = w - 1; x >= 0; x--) {
      if (mask[y * w + x]) last = x;
      if (last - x <= r) tmp[y * w + x] = 1;
    }
  }
  const out = new Uint8Array(w * h);
  for (let x = 0; x < w; x++) {
    let last = -1e9;
    for (let y = 0; y < h; y++) {
      if (tmp[y * w + x]) last = y;
      if (y - last <= r) out[y * w + x] = 1;
    }
    last = 1e9;
    for (let y = h - 1; y >= 0; y--) {
      if (tmp[y * w + x]) last = y;
      if (last - y <= r) out[y * w + x] = 1;
    }
  }
  return out;
}

/**
 * Connected components of `mask`. Pixels are grouped using a dilated copy
 * (so that parts of one dart separated by a thin gap stay together), but each
 * component only reports the pixels of the original mask.
 */
export function components(mask: Uint8Array, w: number, h: number, linkRadius = 2): Component[] {
  const grouping = dilate(mask, w, h, linkRadius);
  const labels = new Int32Array(w * h).fill(-1);
  const result: Component[] = [];
  const stack: number[] = [];
  for (let start = 0; start < w * h; start++) {
    if (!grouping[start] || labels[start] !== -1) continue;
    const label = result.length;
    labels[start] = label;
    stack.push(start);
    const pix: number[] = [];
    let minX = w, minY = h, maxX = 0, maxY = 0, sx = 0, sy = 0;
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % w;
      const y = (i / w) | 0;
      if (mask[i]) {
        pix.push(i);
        sx += x;
        sy += y;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const j = yy * w + xx;
          if (grouping[j] && labels[j] === -1) {
            labels[j] = label;
            stack.push(j);
          }
        }
      }
    }
    result.push({
      pixels: Int32Array.from(pix),
      area: pix.length,
      minX,
      minY,
      maxX,
      maxY,
      cx: pix.length ? sx / pix.length : 0,
      cy: pix.length ? sy / pix.length : 0,
    });
  }
  return result.filter((c) => c.area > 0);
}

/** Fraction of the given pixels that are set in `mask`. */
export function coverage(pixels: Int32Array, mask: Uint8Array): number {
  if (!pixels.length) return 0;
  let n = 0;
  for (let k = 0; k < pixels.length; k++) if (mask[pixels[k]]) n++;
  return n / pixels.length;
}
