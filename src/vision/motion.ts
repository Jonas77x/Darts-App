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

export class MotionGate {
  private prev: Float32Array | null = null;
  private atSettle: Float32Array | null = null;
  private stillCount = 0;
  private dirty = true;
  private noise = 2;
  private opts: Required<Omit<MotionOptions, "centre" | "radius">> & Pick<MotionOptions, "centre" | "radius">;
  private mask: Uint8Array | null = null;

  constructor(opts: MotionOptions = {}) {
    this.opts = { pixelThreshold: 14, minPixels: 6, minFraction: 0.0015, stillFrames: 4, ...opts };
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

  /** Changed pixels between two gray images after removing a global brightness shift. */
  private compare(a: Float32Array, b: Float32Array, threshold: number): { changed: number; absDiffs: number[] } {
    const m = this.mask!;
    let sum = 0, cnt = 0;
    for (let i = 0; i < a.length; i++) {
      if (!m[i] || a[i] < 0 || b[i] < 0) continue;
      sum += a[i] - b[i];
      cnt++;
    }
    const shift = cnt ? sum / cnt : 0;
    let changed = 0;
    const absDiffs: number[] = [];
    for (let i = 0; i < a.length; i++) {
      if (!m[i] || a[i] < 0 || b[i] < 0) continue;
      const d = Math.abs(a[i] - b[i] - shift);
      if (d > threshold) changed++;
      if ((i & 7) === 0) absDiffs.push(d);
    }
    return { changed, absDiffs };
  }

  push(img: RGBAImage): MotionState {
    const n = img.width * img.height;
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
        // slow-moving noise estimate, ignoring frames with real motion
        if (changed < minPixels * 4) this.noise = 0.9 * this.noise + 0.1 * med;
      }
    }
    this.prev = gray;
    const moving = changed >= minPixels;
    let settled = false;
    if (moving) {
      this.stillCount = 0;
      this.dirty = true;
    } else {
      this.stillCount++;
      if (this.stillCount >= this.opts.stillFrames) {
        let differs = this.dirty;
        if (!differs && this.atSettle) differs = this.compare(gray, this.atSettle, threshold).changed >= minPixels;
        if (differs || !this.atSettle) {
          settled = true;
          this.dirty = false;
          this.atSettle = gray;
        }
      }
    }
    return { moving, changedPixels: changed, settled, noise: this.noise, brightness: bsum / area };
  }
}
