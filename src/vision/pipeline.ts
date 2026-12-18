import { RADII } from "./board";
import { boardToImagePoint, canonicalToImageH, DEFAULT_VIEW, type Calibration, type CanonicalView } from "./calibration";
import { scaleImageSide, type Mat3 } from "./homography";
import { warpPerspective, type RGBAImage } from "./image";
import { MotionGate } from "./motion";
import { DartTracker, type TrackerEvent } from "./tracker";

/**
 * Glue between camera frames and the tracker. The caller supplies frames in
 * two sizes: a small one for every tick (motion detection) and, when asked,
 * a full-resolution one (scoring).
 */
export const MOTION_VIEW: CanonicalView = { size: 96, radiusMm: DEFAULT_VIEW.radiusMm };

export type SettledFrame = {
  /** Top-down view of the board used for scoring. */
  canonical: RGBAImage;
  /** The full camera frame it was made from. */
  full: RGBAImage;
  index: number;
};

export class StationPipeline {
  readonly cal: Calibration;
  readonly view: CanonicalView;
  readonly tracker: DartTracker;
  readonly motion: MotionGate;
  private hFull: Mat3;
  private frameCount = 0;
  lastSettled: SettledFrame | null = null;
  /** Settled frames kept for corrections and training data, by index. */
  readonly recent = new Map<number, SettledFrame>();

  constructor(cal: Calibration, opts: { view?: CanonicalView; ignoreShadows?: boolean } = {}) {
    this.cal = cal;
    this.view = opts.view ?? DEFAULT_VIEW;
    this.tracker = new DartTracker({ view: this.view, cameraFoot: cal.cameraFoot, ignoreShadows: opts.ignoreShadows });
    const c = MOTION_VIEW.size / 2;
    this.motion = new MotionGate({ centre: { x: c, y: c }, radius: c, pixelThreshold: 16, minPixels: 2, stillFrames: 4 });
    this.hFull = canonicalToImageH(cal, this.view);
  }

  /** Homography for warping a small frame of the given size into the motion view. */
  motionH(smallWidth: number, smallHeight: number): Mat3 {
    const sx = smallWidth / this.cal.imageWidth;
    const sy = smallHeight / this.cal.imageHeight;
    return scaleImageSide(canonicalToImageH(this.cal, MOTION_VIEW), sx, sy);
  }

  /** Feed a small frame. Returns true when the picture has just settled. */
  tick(small: RGBAImage): { settled: boolean; moving: boolean } {
    const warped = warpPerspective(small, this.motionH(small.width, small.height), MOTION_VIEW.size, MOTION_VIEW.size);
    const st = this.motion.push(warped);
    return { settled: st.settled, moving: st.moving };
  }

  /** Feed the full-resolution frame taken when the picture settled. */
  settle(full: RGBAImage): { events: TrackerEvent[]; frame: SettledFrame } {
    if (full.width !== this.cal.imageWidth || full.height !== this.cal.imageHeight) {
      throw new Error("Kamerabild hat eine andere Größe als bei der Kalibrierung");
    }
    const canonical = warpPerspective(full, this.hFull, this.view.size, this.view.size);
    const frame: SettledFrame = { canonical, full, index: ++this.frameCount };
    const events = this.tracker.process(canonical);
    this.lastSettled = frame;
    this.recent.set(frame.index, frame);
    // keep memory bounded: about two visits worth of frames
    const keep = 14;
    for (const k of [...this.recent.keys()]) if (k <= this.frameCount - keep) this.recent.delete(k);
    return { events, frame };
  }

  warp(full: RGBAImage): RGBAImage {
    return warpPerspective(full, this.hFull, this.view.size, this.view.size);
  }

  resetEmpty(full: RGBAImage): void {
    const canonical = this.warp(full);
    this.tracker.reset(canonical);
    this.motion.markDirty();
  }
}

/** Bounding box (image px) of the board incl. number ring, with a margin. */
export function boardBox(cal: Calibration, marginMm = 15): { x: number; y: number; w: number; h: number } {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let a = 0; a < 360; a += 10) {
    const t = (a * Math.PI) / 180;
    const p = boardToImagePoint(cal, { x: (RADII.board + marginMm) * Math.cos(t), y: (RADII.board + marginMm) * Math.sin(t) });
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  x0 = Math.max(0, Math.floor(x0));
  y0 = Math.max(0, Math.floor(y0));
  x1 = Math.min(cal.imageWidth, Math.ceil(x1));
  y1 = Math.min(cal.imageHeight, Math.ceil(y1));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

