import type { RGBAImage } from "./image";

/**
 * Cheap motion detector on small images. Reports "settled" once the picture
 * has been still for `stillFrames` frames after something changed.
 */
export type MotionOptions = {
  /** Per-pixel change (0-255) that counts as motion. */
  pixelThreshold?: number;
  /** Number of changed pixels that counts as motion. */
  minPixels?: number;
  /** Consecutive still frames needed before a settle. */
  stillFrames?: number;
  /** Only look at pixels inside this circle. */
  centre?: { x: number; y: number };
  radius?: number;
};

export type MotionState = { moving: boolean; changedPixels: number; settled: boolean };

export class MotionGate {
  private prev: Float32Array | null = null;
  private stillCount = 0;
  private dirty = true;
  private opts: Required<Omit<MotionOptions, "centre" | "radius">> & Pick<MotionOptions, "centre" | "radius">;

  constructor(opts: MotionOptions = {}) {
    this.opts = { pixelThreshold: 18, minPixels: 3, stillFrames: 4, ...opts };
  }

  /** Force a settle on the next still frame (e.g. after calibration). */
  markDirty(): void {
    this.dirty = true;
  }

  push(img: RGBAImage): MotionState {
    const n = img.width * img.height;
    const gray = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      gray[i] = img.data[o + 3] === 0 ? -1 : 0.3 * img.data[o] + 0.59 * img.data[o + 1] + 0.11 * img.data[o + 2];
    }
    let changed = 0;
    if (this.prev) {
      // Remove global brightness change (auto exposure) before comparing.
      let sum = 0, cnt = 0;
      for (let i = 0; i < n; i++) {
        if (gray[i] < 0 || this.prev[i] < 0 || !this.inside(i, img.width)) continue;
        sum += gray[i] - this.prev[i];
        cnt++;
      }
      const shift = cnt ? sum / cnt : 0;
      for (let i = 0; i < n; i++) {
        if (gray[i] < 0 || this.prev[i] < 0 || !this.inside(i, img.width)) continue;
        if (Math.abs(gray[i] - this.prev[i] - shift) > this.opts.pixelThreshold) changed++;
      }
    }
    this.prev = gray;
    const moving = changed >= this.opts.minPixels;
    let settled = false;
    if (moving) {
      this.stillCount = 0;
      this.dirty = true;
    } else {
      this.stillCount++;
      if (this.dirty && this.stillCount >= this.opts.stillFrames) {
        settled = true;
        this.dirty = false;
      }
    }
    return { moving, changedPixels: changed, settled };
  }

  private inside(i: number, w: number): boolean {
    const { centre, radius } = this.opts;
    if (!centre || radius === undefined) return true;
    const x = (i % w) + 0.5 - centre.x;
    const y = ((i / w) | 0) + 0.5 - centre.y;
    return x * x + y * y <= radius * radius;
  }
}
