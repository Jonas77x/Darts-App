import type { RGBAImage } from "./image";

/**
 * Cheap motion detector on small images. Reports "settled" once the picture
 * has been still for `stillFrames` frames after something changed.
 *
 * Real phone cameras are noisy and change exposure on their own, so the
 * thresholds adapt to the measured noise. Besides frame-to-frame motion, the
 * current still picture is also compared with the picture at the last settle:
 * if they differ (e.g. a dart arrived between two frames), it settles too.
 */
export type MotionOptions = {
  /** Minimum per-pixel change (0-255) that counts as motion. */
  pixelThreshold?: number;
  /** Minimum number of changed pixels that counts as motion. */
  minPixels?: number;
  /** Fraction of the area that always counts as motion. */
  minFraction?: number;
  /** Consecutive still frames needed before a settle. */
  stillFrames?: number;
  /** After this many frames of small but never-ending change, settle anyway. */
  maxWaitFrames?: number;
  /** Only look at pixels inside this circle. */
  centre?: { x: number; y: number };
  radius?: number;
};

export type MotionState = {
  moving: boolean;
  changedPixels: number;
  settled: boolean;
  /** Estimated noise (median absolute frame difference). */
  noise: number;
  /** Mean brightness 0-255 of the watched area. */
  brightness: number;
};

/** How far (in pixels of the small picture) the camera may shake without counting as motion. */
const SHAKE_PX = 1.2;

export class MotionGate {
  private prev: Float32Array | null = null;
  private atSettle: Float32Array | null = null;
  private stillCount = 0;
  /** Frames since the last settle. */
  private sinceSettle = 0;
  private dirty = true;
  private noise = 2;
  private opts: Required<Omit<MotionOptions, "centre" | "radius">> & Pick<MotionOptions, "centre" | "radius">;
  private mask: Uint8Array | null = null;

  constructor(opts: MotionOptions = {}) {
    this.opts = { pixelThreshold: 14, minPixels: 6, minFraction: 0.0015, stillFrames: 4, maxWaitFrames: 100, ...opts };
  }

  /** Force a settle on the next still frame (e.g. after calibration). */
  markDirty(): void {
    this.dirty = true;
  }

  private buildMask(w: number, h: number) {
    const m = new Uint8Array(w * h);
    const { centre, radius } = this.opts;
    for (let i = 0; i < w * h; i++) {
      if (!centre || radius === undefined) {
        m[i] = 1;
        continue;
      }
      const x = (i % w) + 0.5 - centre.x;
      const y = ((i / w) | 0) + 0.5 - centre.y;
      m[i] = x * x + y * y <= radius * radius ? 1 : 0;
    }
    return m;
  }

  /** Width of the images (for the neighbour check). */
  private width = 0;

  /**
   * Changed pixels between two gray images after removing a global brightness
   * shift. A pixel only counts when a neighbour changed too: camera noise
   * makes single pixels jump (more so zoomed in under dim light), a dart or
   * a hand changes connected areas.
   */
  private compare(a: Float32Array, b: Float32Array, threshold: number): { changed: number; absDiffs: number[] } {
    const m = this.mask!;
    let sum = 0, cnt = 0;
    for (let i = 0; i < a.length; i++) {
      if (!m[i] || a[i] < 0 || b[i] < 0) continue;
      sum += a[i] - b[i];
      cnt++;
    }
    const shift = cnt ? sum / cnt : 0;
    const over = new Uint8Array(a.length);
    const absDiffs: number[] = [];
    const w = this.width || Math.round(Math.sqrt(a.length));
    const h = Math.floor(a.length / w);
    for (let i = 0; i < a.length; i++) {
      if (!m[i] || a[i] < 0 || b[i] < 0) continue;
      const d = Math.abs(a[i] - b[i] - shift);
      if ((i & 7) === 0) absDiffs.push(d);
      if (d <= threshold) continue;
      // The phone shakes a tiny bit all the time (holder, image stabiliser,
      // zoom). On the high-contrast board that alone changes every wire and
      // edge. Allow as much change as a shift of about a pixel can explain
      // there (the local slope of the picture); flat areas stay sensitive.
      const x = i % w, y = (i / w) | 0;
      const gx = x > 0 && x < w - 1 && b[i - 1] >= 0 && b[i + 1] >= 0 ? Math.abs(b[i + 1] - b[i - 1]) / 2 : 0;
      const gy = y > 0 && y < h - 1 && b[i - w] >= 0 && b[i + w] >= 0 ? Math.abs(b[i + w] - b[i - w]) / 2 : 0;
      if (d > threshold + SHAKE_PX * Math.hypot(gx, gy)) over[i] = 1;
    }
    let changed = 0;
    for (let i = 0; i < a.length; i++) {
      if (!over[i]) continue;
      const x = i % w;
      if ((x > 0 && over[i - 1]) || (x < w - 1 && over[i + 1]) || (i >= w && over[i - w]) || (i + w < a.length && over[i + w])) changed++;
    }
    return { changed, absDiffs };
  }

  push(img: RGBAImage): MotionState {
    const n = img.width * img.height;
    this.width = img.width;
    if (!this.mask || this.mask.length !== n) this.mask = this.buildMask(img.width, img.height);
    const gray = new Float32Array(n);
    let bsum = 0, bcnt = 0;
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      if (img.data[o + 3] === 0) {
        gray[i] = -1;
        continue;
      }
      gray[i] = 0.3 * img.data[o] + 0.59 * img.data[o + 1] + 0.11 * img.data[o + 2];
      if (this.mask[i]) {
        bsum += gray[i];
        bcnt++;
      }
    }
    // Soften fine detail (wires, sisal fibres): in the small picture they
    // flicker with every tiny shake, while a dart or a hand stays visible.
    blur3(gray, img.width, img.height);
    const area = Math.max(1, bcnt);
    const minPixels = Math.max(this.opts.minPixels, this.opts.minFraction * area);
    const threshold = Math.max(this.opts.pixelThreshold, this.noise * 4 + 4);
    let changed = 0;
    if (this.prev) {
      const r = this.compare(gray, this.prev, threshold);
      changed = r.changed;
      if (r.absDiffs.length) {
        r.absDiffs.sort((x, y) => x - y);
        const med = r.absDiffs[r.absDiffs.length >> 1];
        // Noise estimate from the median change: a dart, a hand or even a
        // person change far less than half of the board, so the median stays
        // at the noise level. (It used to adapt only on quiet frames, so a
        // noisy camera, e.g. zoomed in under dim light, counted as moving
        // forever and no still picture was ever taken.)
        if (changed < area * 0.4) this.noise = 0.85 * this.noise + 0.15 * med;
      }
    }
    this.prev = gray;
    const moving = changed >= minPixels;
    let settled = false;
    this.sinceSettle++;
    if (moving && this.dirty && this.sinceSettle > this.opts.maxWaitFrames && changed < 0.03 * area) {
      // Never "moving" for ever: small changes that do not stop (a flickering
      // lamp, a camera that keeps adjusting) must not keep the station blind.
      settled = true;
      this.dirty = false;
      this.atSettle = gray;
      this.stillCount = 0;
      this.sinceSettle = 0;
    } else if (moving) {
      this.stillCount = 0;
      this.dirty = true;
    } else {
      this.stillCount++;
      if (this.stillCount >= this.opts.stillFrames) {
        let differs = this.dirty;
        if (!differs && this.atSettle) differs = this.compare(gray, this.atSettle, threshold).changed >= minPixels;
        if (differs || !this.atSettle) {
          settled = true;
          this.sinceSettle = 0;
          this.dirty = false;
          this.atSettle = gray;
        }
      }
    }
    return { moving, changedPixels: changed, settled, noise: this.noise, brightness: bsum / area };
  }
}

/** 3x3 box blur in place; pixels outside the picture (-1) stay outside and are left out. */
function blur3(g: Float32Array, w: number, h: number) {
  const src = g.slice();
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (src[i] < 0) continue;
      let s = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const v = src[yy * w + xx];
          if (v < 0) continue;
          s += v;
          n++;
        }
      }
      g[i] = s / n;
    }
  }
}
