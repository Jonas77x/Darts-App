import { calibrationBoardPoints, RADII, type Point } from "./board";
import { boardToCanonical, boardToImagePoint, calibrate, canonicalToBoard, canonicalToImageH, DEFAULT_VIEW, pxPerMm, type Calibration, type CanonicalView } from "./calibration";
import { alignToReference, type AlignResult } from "./align";
import { autoCalibrate, GOOD_QUALITY, rotatePoints } from "./autocalib";
import { applyH, computeHomography, mul3, scaleImageSide, type Mat3 } from "./homography";
import { warpPerspective, type RGBAImage } from "./image";
import { MotionGate, type MotionState } from "./motion";
import { DartTracker, type TrackerEvent } from "./tracker";
import { predictTip, type RunModel } from "./tipModel";

/**
 * Glue between camera frames and the tracker. The caller supplies frames in
 * two sizes: a small one for every tick (motion detection) and, when asked,
 * a full-resolution one (scoring).
 */
/** Without any movement, check the board position at least this often. */
export const CHECK_EVERY_MS = 4000;

export const MOTION_VIEW: CanonicalView = { size: 128, radiusMm: DEFAULT_VIEW.radiusMm };

/** Size of the stored training windows (larger than the model input, so corrections still fit). */
export const DART_CROP = 192;

export type DartCrop = { left: number; top: number; before: RGBAImage; after: RGBAImage };

export function cropImage(img: RGBAImage, left: number, top: number, size: number): RGBAImage {
  const out = { width: size, height: size, data: new Uint8ClampedArray(size * size * 4) };
  for (let v = 0; v < size; v++) {
    const y = top + v;
    if (y < 0 || y >= img.height) continue;
    for (let u = 0; u < size; u++) {
      const x = left + u;
      if (x < 0 || x >= img.width) continue;
      const i = (y * img.width + x) * 4;
      const o = (v * size + u) * 4;
      out.data[o] = img.data[i];
      out.data[o + 1] = img.data[i + 1];
      out.data[o + 2] = img.data[i + 2];
      out.data[o + 3] = img.data[i + 3];
    }
  }
  return out;
}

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
  lastMotion: MotionState | null = null;
  /** Follow slow camera drift (phone sagging in the holder) by aligning every still with the empty board. */
  stabilize = true;
  /** Result of the last alignment (diagnostics). */
  lastAlign: AlignResult | null = null;
  /** Time of the last still picture (for the regular position check). */
  private lastSettleMs: number | null = null;
  /** Still picture at which the board was last searched for after a knock (searching is slow). */
  private lastSearch = -100;
  /** How many times the station found the board again by itself after the phone was knocked. */
  realignCount = 0;
  /** How the last knock was handled (diagnostics): "wide" alignment or a new "search" for the board. */
  lastRecovery: "wide" | "search" | null = null;
  /** Number of still pictures analysed so far (diagnostics). */
  get settleCount(): number {
    return this.frameCount;
  }
  lastSettled: SettledFrame | null = null;
  /** Optional tip model (see tipModel.ts). */
  tipModel: RunModel | null = null;
  /** Before/after windows (canonical px) around each new dart, by dart id. */
  readonly dartCrops = new Map<number, DartCrop>();
  /** Settled frames kept for corrections and training data, by index. */
  readonly recent = new Map<number, SettledFrame>();

  constructor(cal: Calibration, opts: { view?: CanonicalView; ignoreShadows?: boolean } = {}) {
    this.cal = cal;
    this.view = opts.view ?? DEFAULT_VIEW;
    this.tracker = new DartTracker({ view: this.view, cameraFoot: cal.cameraFoot, ignoreShadows: opts.ignoreShadows });
    const c = MOTION_VIEW.size / 2;
    this.motion = new MotionGate({ centre: { x: c, y: c }, radius: c, stillFrames: 4 });
    this.hFull = canonicalToImageH(cal, this.view);
  }

  /** Homography for warping a small frame of the given size into the motion view (follows the current camera position). */
  motionH(smallWidth: number, smallHeight: number): Mat3 {
    const sx = smallWidth / this.cal.imageWidth;
    const sy = smallHeight / this.cal.imageHeight;
    const k = this.view.size / MOTION_VIEW.size;
    return scaleImageSide(mul3(this.hFull, [k, 0, 0, 0, k, 0, 0, 0, 1]), sx, sy);
  }

  /** Board mm -> camera image px, as the camera sits now (after drift and knocks). */
  get boardToImage(): Mat3 {
    const k = pxPerMm(this.view);
    const c = this.view.size / 2;
    return mul3(this.hFull, [k, 0, c, 0, -k, c, 0, 0, 1]);
  }

  /** The four calibration points as the camera sits now (to store them). */
  currentPoints(): Point[] {
    const H = this.boardToImage;
    return calibrationBoardPoints().map((p) => applyH(H, p));
  }

  /**
   * The phone was knocked: the picture no longer lines up with the empty
   * board. First try a wider alignment; if that fails, find the board again
   * from scratch and line that up with the empty board. The visit and its
   * darts stay as they are. Returns the new warp or null.
   */
  private recover(full: RGBAImage, ref: RGBAImage, canonical: RGBAImage): Mat3 | null {
    const wide = alignToReference(ref, canonical, 40);
    if (wide.ok) {
      this.lastRecovery = "wide";
      return mul3(this.hFull, wide.H);
    }
    if (this.frameCount - this.lastSearch < 3) return null;
    this.lastSearch = this.frameCount;
    const found = autoCalibrate(full);
    if (!found || found.quality < GOOD_QUALITY) return null;
    // The board's colours repeat every 36°: keep the turn closest to the old one.
    const best = closestTurn(found.points, this.boardToImage);
    const H2 = canonicalToImageH(calibrate(best, full.width, full.height), this.view);
    const c2 = warpPerspective(full, H2, this.view.size, this.view.size);
    const fine = alignToReference(ref, c2, 12);
    if (!fine.ok) return null;
    this.lastRecovery = "search";
    return mul3(H2, fine.H);
  }

  /**
   * Feed a small frame. Returns true when the picture has just settled.
   * With a time, a still picture is also taken every few seconds when
   * nothing moves, so the board position is checked all the time.
   */
  tick(small: RGBAImage, timeMs?: number): MotionState {
    if (timeMs !== undefined) {
      if (this.lastSettleMs === null || timeMs < this.lastSettleMs) this.lastSettleMs = timeMs;
      else if (timeMs - this.lastSettleMs > CHECK_EVERY_MS) {
        this.motion.markDirty();
        this.lastSettleMs = timeMs;
      }
    }
    const warped = warpPerspective(small, this.motionH(small.width, small.height), MOTION_VIEW.size, MOTION_VIEW.size);
    const st = this.motion.push(warped);
    this.lastMotion = st;
    return st;
  }

  /**
   * Like settle(), then lets the tip model re-measure every new dart. The
   * model only replaces the classical estimate when it is confident and close.
   */
  async settleRefined(full: RGBAImage, timeMs?: number): Promise<{ events: TrackerEvent[]; frame: SettledFrame }> {
    const res = this.settle(full, timeMs);
    const before = this.tracker.lastBefore;
    if (!before) return res;
    for (const e of res.events) {
      if (e.type !== "dart" || !e.dart.tip) continue;
      // keep before/after windows: training data for the tip model
      const c = boardToCanonical(this.view, e.dart.tip);
      const left = Math.round(c.x - DART_CROP / 2);
      const top = Math.round(c.y - DART_CROP / 2);
      this.dartCrops.set(e.dart.id, { left, top, before: cropImage(before, left, top, DART_CROP), after: cropImage(res.frame.canonical, left, top, DART_CROP) });
      if (this.dartCrops.size > 30) this.dartCrops.delete(this.dartCrops.keys().next().value!);
      if (this.tipModel) await refineWithModel(this.tipModel, this.tracker, this.view, before, res.frame.canonical, e.dart.id, e.dart.tip);
    }
    return res;
  }

  /** Feed the full-resolution frame taken when the picture settled. */
  settle(full: RGBAImage, timeMs?: number): { events: TrackerEvent[]; frame: SettledFrame } {
    if (full.width !== this.cal.imageWidth || full.height !== this.cal.imageHeight) {
      throw new Error("Kamerabild hat eine andere Größe als bei der Kalibrierung");
    }
    let canonical = warpPerspective(full, this.hFull, this.view.size, this.view.size);
    const ref = this.tracker.reference;
    if (timeMs !== undefined) this.lastSettleMs = timeMs;
    let realigned = false;
    if (this.stabilize && ref) {
      const a = alignToReference(ref, canonical);
      this.lastAlign = a;
      if (a.ok && a.shift > 0.3) {
        this.hFull = mul3(this.hFull, a.H);
        canonical = warpPerspective(full, this.hFull, this.view.size, this.view.size);
      } else if (!a.ok) {
        const H = this.recover(full, ref, canonical);
        if (H) {
          this.hFull = H;
          canonical = warpPerspective(full, this.hFull, this.view.size, this.view.size);
          this.realignCount++;
          realigned = true;
        }
      }
    }
    const frame: SettledFrame = { canonical, full, index: ++this.frameCount };
    const events = this.tracker.process(canonical, timeMs);
    if (realigned) events.unshift({ type: "camera-realigned" });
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


/** The tip model must answer within this time, else the classical tip stays. */
export const MODEL_TIMEOUT_MS = 3000;

/** Minimum model confidence to override the classical tip. */
export const MODEL_MIN_CONFIDENCE = 0.25;
/** The model may move the tip at most this far (mm). */
export const MODEL_MAX_SHIFT_MM = 40;

export async function refineWithModel(
  run: RunModel,
  tracker: DartTracker,
  view: CanonicalView,
  before: RGBAImage,
  after: RGBAImage,
  dartId: number,
  tip: { x: number; y: number },
): Promise<boolean> {
  const c = boardToCanonical(view, tip);
  // never let a stuck model stop the station: give up after a few seconds
  const pred = await Promise.race([predictTip(run, before, after, c), new Promise<null>((r) => setTimeout(() => r(null), MODEL_TIMEOUT_MS))]);
  if (!pred) return false;
  if (pred.confidence < MODEL_MIN_CONFIDENCE) return false;
  const b = canonicalToBoard(view, pred.tip.x, pred.tip.y);
  if (Math.hypot(b.x - tip.x, b.y - tip.y) > MODEL_MAX_SHIFT_MM) return false;
  return tracker.refineDart(dartId, b) !== null;
}

/**
 * The board's colours repeat every 36°, so a board found from scratch may
 * come out turned by a few segments. Of the ten possible turns, take the
 * one closest to where the board was before (old: board mm -> image px),
 * so the numbers the player set up (20 at the 20) stay right.
 */
export function closestTurn(points: Point[], old: Mat3): Point[] {
  const Hf = computeHomography(calibrationBoardPoints(), points);
  const probes = [{ x: 0, y: 140 }, { x: 140, y: 0 }, { x: 0, y: -140 }, { x: -140, y: 0 }];
  let best: Point[] = points, bestD = Infinity;
  for (let t = 0; t < 10; t++) {
    const pts = rotatePoints(Hf, t * 36);
    const Ht = computeHomography(calibrationBoardPoints(), pts);
    const d = probes.reduce((s, p) => s + Math.hypot(applyH(Ht, p).x - applyH(old, p).x, applyH(Ht, p).y - applyH(old, p).y), 0);
    if (d < bestD) {
      bestD = d;
      best = pts;
    }
  }
  return best;
}
