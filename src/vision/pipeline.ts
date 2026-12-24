import { calibrationBoardPoints, RADII, type Point } from "./board";
import { boardToCanonical, boardToImagePoint, calibrate, canonicalToBoard, canonicalToImageH, DEFAULT_VIEW, pxPerMm, type Calibration, type CanonicalView } from "./calibration";
import { alignToReference, type AlignResult } from "./align";
import { autoCalibrate, GOOD_QUALITY, rotatePoints } from "./autocalib";
import { applyH, computeHomography, mul3, scaleImageSide, type Mat3 } from "./homography";
import { warpPerspective, type RGBAImage } from "./image";
import { SAME_EDGES } from "./light";
import { MotionGate, type MotionState } from "./motion";
import { snapToBoard, type SnapResult } from "./snap";
import { DartTracker, waitsForPull, type TrackedDart, type TrackerEvent } from "./tracker";
import { predictTip, TIP_CROP, tipWindow, type RunModel, type TipPrediction } from "./tipModel";

/**
 * Glue between camera frames and the tracker. The caller supplies frames in
 * two sizes: a small one for every tick (motion detection) and, when asked,
 * a full-resolution one (scoring).
 */
/** Without any movement, check the board position at least this often. */
export const CHECK_EVERY_MS = 4000;

/** The view follows the empty board this closely (mm); below it the measurement itself is no better. */
const SNAP_FROM_MM = 0.3;
/** With darts in the board the view is only pulled back if it slipped this far (mm). */
const SLIPPED_MM = 1;
/** Fraction of the picture that may differ from the previous one while the board counts as untouched. */
const QUIET = 0.002;

export const MOTION_VIEW: CanonicalView = { size: 128, radiusMm: DEFAULT_VIEW.radiusMm };

/** What the station saw of one new dart: the model's window before and after, and both measurements. */
export type DartCrop = {
  /** Corner of the window in the top-down view (canonical px). */
  left: number;
  top: number;
  before: RGBAImage;
  after: RGBAImage;
  /** Tip from the difference picture alone (canonical px). */
  classic: Point;
  /** The tip model's answer (canonical px), used only if it was sure enough. */
  model: TipPrediction | null;
};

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
  /** Where the real rings and wires were in the last still picture, compared with the view (diagnostics). */
  lastSnap: SnapResult | null = null;
  /** Time of the last still picture (for the regular position check). */
  private lastSettleMs: number | null = null;
  /** Still picture at which the board was last searched for after a knock (searching is slow). */
  private lastSearch = -100;
  /** How many times the station found the board again by itself after the phone was knocked. */
  realignCount = 0;
  /** How the last knock was handled (diagnostics): by its rings and wires ("snap"), a "wide" alignment or a new "search" for the board. */
  lastRecovery: "snap" | "wide" | "search" | null = null;
  /** Number of still pictures analysed so far (diagnostics). */
  get settleCount(): number {
    return this.frameCount;
  }
  lastSettled: SettledFrame | null = null;
  /** Optional tip model (see tipModel.ts). */
  tipModel: RunModel | null = null;
  /** Before/after windows (canonical px) around each new dart, by dart id. */
  readonly dartCrops = new Map<number, DartCrop>();
  /** Tips seen in the last look between two still pictures (canonical px), by dart id. */
  private glimpses = new Map<number, Point>();
  /** The last still picture in which a new dart appeared (kept in `recent`). */
  private dartFrame = -1;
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
    // the rings and wires themselves say best where the board is, if it moved only a little
    const s = snapToBoard(full, this.view, this.hFull);
    if (s.ok) {
      const H = mul3(this.hFull, s.H);
      const fine = alignToReference(ref, warpPerspective(full, H, this.view.size, this.view.size));
      if (fine.ok) {
        this.lastRecovery = "snap";
        return mul3(H, fine.H);
      }
    }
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
    const after = res.frame.canonical;
    for (const dart of this.tracker.uncovered()) {
      const free = this.tracker.withoutDart(after, dart);
      res.events.push(...(await this.measureAgain(dart, dart.pixels, free, after)));
    }
    const fresh = res.events.flatMap((e) => (e.type === "dart" && e.dart.tip ? [{ dart: e.dart, classic: boardToCanonical(this.view, e.dart.tip) }] : []));
    if (!fresh.length) return res;
    const again = res.events.flatMap((e) => (e.type === "dart" && e.again ? [e.dart] : []));
    const model = this.tipModel ? await refineNewDarts(this.tipModel, this.tracker, this.view, before, after, res.events) : null;
    if (model) res.events = model.events;
    for (const { dart, classic } of fresh) {
      if (!res.events.some((e) => e.type === "dart" && e.dart === dart)) continue;
      this.keepCrop(dart, dart.pixels, dart.source === "late" ? this.tracker.withoutDart(after, dart) : before, after, classic, model?.answers.get(dart.id) ?? null);
    }
    // for everybody else a dart that was looked at once more is no new dart
    const { visit } = this.tracker;
    res.events = [
      ...res.events.map((e): TrackerEvent => (e.type === "dart" && e.again ? { type: "dart-updated", visit, dart: e.dart, before: e.again } : e)),
      ...again.filter((dart) => !visit.darts.includes(dart)).map((dart): TrackerEvent => ({ type: "dart-retracted", visit, dart })),
    ];
    return res;
  }

  /** Keep the windows before and after: training data for the tip model. */
  private keepCrop(dart: TrackedDart, pixels: Int32Array, before: RGBAImage, after: RGBAImage, classic: Point, model: TipPrediction | null): void {
    const { left, top } = tipWindow(classic, { pixels, width: before.width });
    this.dartCrops.set(dart.id, { left, top, before: cropImage(before, left, top, TIP_CROP), after: cropImage(after, left, top, TIP_CROP), classic, model });
    if (this.dartCrops.size > 12) this.dartCrops.delete(this.dartCrops.keys().next().value!);
  }

  /** Is the station waiting for a dart to be pulled to see the point of another one? */
  get waiting(): boolean {
    return this.tracker.visit.darts.some(waitsForPull);
  }

  /**
   * The dart in front of a hidden point is gone: measure that dart again.
   * With `twice` the answer only counts if the last look said the same (a
   * picture taken while a hand is still moving).
   */
  private async measureAgain(dart: TrackedDart, pixels: Int32Array, before: RGBAImage, after: RGBAImage, twice = false): Promise<TrackerEvent[]> {
    if (!this.tipModel || !dart.tip) return [];
    const old = boardToCanonical(this.view, dart.tip);
    const p = await askModel(this.tipModel, this.view, before, after, dart, pixels);
    if (!p || p.confidence < (twice ? MODEL_SURE : MODEL_MIN_CONFIDENCE)) return [];
    if (twice) {
      const last = this.glimpses.get(dart.id);
      this.glimpses.set(dart.id, p.tip);
      if (!last || Math.hypot(last.x - p.tip.x, last.y - p.tip.y) > SAME_LOOK_MM * pxPerMm(this.view)) return [];
    }
    // the player may have answered in the meantime
    if (!waitsForPull(dart)) return [];
    this.glimpses.delete(dart.id);
    const score = dart.score;
    dart.hiddenBy = undefined;
    dart.uncovered = true;
    dart.pixels = pixels;
    this.tracker.refineDart(dart.id, canonicalToBoard(this.view, p.tip.x, p.tip.y), p.confidence < MODEL_SURE);
    this.keepCrop(dart, pixels, before, after, old, p);
    return [{ type: "dart-updated", visit: this.tracker.visit, dart, before: score, uncovered: true }];
  }

  /**
   * Look between two still pictures, while darts are being pulled, whether a
   * hidden point is visible now: nobody holds still after every single dart.
   */
  async peek(full: RGBAImage): Promise<TrackerEvent[]> {
    const ref = this.tracker.reference;
    if (!this.waiting || !this.tipModel || !ref || full.width !== this.cal.imageWidth || full.height !== this.cal.imageHeight) return [];
    let canonical = this.warp(full);
    // pulling a dart shakes the board a little
    const a = alignToReference(ref, canonical);
    if (a.ok && a.shift > 0.3) canonical = warpPerspective(full, mul3(this.hFull, a.H), this.view.size, this.view.size);
    const events: TrackerEvent[] = [];
    for (const { dart, pixels, before } of this.tracker.peek(canonical)) events.push(...(await this.measureAgain(dart, pixels, before, canonical, true)));
    return events;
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
    if (this.stabilize && ref) {
      const s = (this.lastSnap = snapToBoard(full, this.view, this.hFull));
      // the picture was lined up with the wrong thing: go by the board itself
      if (s.ok && s.shift > SLIPPED_MM) {
        const H = mul3(this.hFull, s.H);
        const c2 = warpPerspective(full, H, this.view.size, this.view.size);
        const fine = alignToReference(ref, c2);
        if (fine.ok && fine.shift < pxPerMm(this.view)) {
          this.hFull = mul3(H, fine.H);
          canonical = this.warp(full);
        }
      }
    }
    const frame: SettledFrame = { canonical, full, index: ++this.frameCount };
    const events = this.tracker.process(canonical, timeMs);
    if (this.stabilize && this.boardIsBare(events)) {
      // nothing in the board: the moment to pull the view exactly onto it
      if (this.snap(full)) {
        frame.canonical = this.warp(full);
        this.tracker.rebase(frame.canonical);
      }
    }
    if (realigned) events.unshift({ type: "camera-realigned" });
    this.lastSettled = frame;
    this.recent.set(frame.index, frame);
    // keep memory bounded, but never lose the picture with the visit's darts:
    // a shaky phone gives a dozen still pictures before the darts are pulled
    if (events.some((e) => e.type === "dart" && e.dart.source === "auto")) this.dartFrame = frame.index;
    const keep = 10;
    for (const k of [...this.recent.keys()]) if (k <= this.frameCount - keep && k !== this.dartFrame) this.recent.delete(k);
    return { events, frame };
  }

  warp(full: RGBAImage): RGBAImage {
    return warpPerspective(full, this.hFull, this.view.size, this.view.size);
  }

  /**
   * Pull the view exactly onto the rings and wires in this picture. True if
   * that changed it.
   */
  private snap(full: RGBAImage): boolean {
    const s = (this.lastSnap = snapToBoard(full, this.view, this.hFull));
    if (!s.ok || s.shift <= SNAP_FROM_MM) return false;
    this.hFull = mul3(this.hFull, s.H);
    return true;
  }

  /** The visit has just ended, or it has no darts yet and nothing changed. */
  private boardIsBare(events: TrackerEvent[]): boolean {
    if (events.some((e) => e.type === "visit-done")) return true;
    const { visit, lastDiff } = this.tracker;
    return visit.phase === "throwing" && visit.darts.length === 0 && events.length === 0 && lastDiff !== null && lastDiff.changedFraction < QUIET;
  }

  resetEmpty(full: RGBAImage): void {
    if (this.stabilize) this.snap(full);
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
export const MODEL_MIN_CONFIDENCE = 0.15;

/** Below this the tip counts as unsure and the station asks the player to check it. */
export const MODEL_SURE = 0.55;

/** Below this the model sees no dart at all. Real throws: at least 0.17 for every dart, at most 0.11 for changes of the light. */
export const MODEL_NO_DART = 0.13;
/** Then so many edges that stayed the same are enough to say that only the light changed (real darts: at most 0.50). */
const SOME_EDGES = 0.6;
/** Below this the model is sure enough that something on the number ring is no dart, whatever it looks like. */
const MODEL_ONLY_RING = 0.03;
/** Outside this radius (mm) there is only the number ring. */
const RING_FROM_MM = 190;

/** Below this, a tip right beside another dart counts as hidden behind it. */
export const HIDDEN_BELOW = 0.75;
/** A hidden point shows up as a tip this close (mm) to the dart in front of it. */
const HIDDEN_REACH_MM = 6;
/** So unsure means: no tip to be seen. If the dart touches another one, that one hides it. */
const NO_TIP_SEEN = 0.4;
/** Two looks at a dart while others are pulled must agree this well (mm). */
const SAME_LOOK_MM = 1.5;

/** Two new darts closer than this (mm) in one picture are one dart that came apart in the difference picture. */
const SAME_DART_MM = 4;

/**
 * Let the tip model measure every new dart in `events` and drop what is no
 * dart: the shadow or flight of a dart that came apart into two changes, and
 * changes of the light. Those must not take the place of a real dart.
 */
export async function refineNewDarts(
  run: RunModel,
  tracker: DartTracker,
  view: CanonicalView,
  before: RGBAImage,
  after: RGBAImage,
  events: TrackerEvent[],
): Promise<{ events: TrackerEvent[]; answers: Map<number, TipPrediction | null> }> {
  const darts = events.flatMap((e) => (e.type === "dart" && e.dart.tip ? [e.dart] : []));
  const answers = new Map<number, TipPrediction | null>();
  // while pulling, the picture before still shows the dart that was just taken out
  for (const d of darts) answers.set(d.id, await askModel(run, view, d.source === "late" ? tracker.withoutDart(after, d) : before, after, d));
  const sure = (d: TrackedDart) => answers.get(d.id)?.confidence ?? null;
  // the surest first: it keeps its place when two changes belong to one dart
  const kept: TrackedDart[] = [];
  const drop = new Set<TrackedDart>();
  for (const d of [...darts].sort((a, b) => (sure(b) ?? 0) - (sure(a) ?? 0))) {
    const p = answers.get(d.id);
    if (p && nothingLanded(tracker, view, d, p.confidence, after)) drop.add(d);
    else if (p && p.confidence >= MODEL_MIN_CONFIDENCE) {
      const tip = canonicalToBoard(view, p.tip.x, p.tip.y);
      if (kept.some((k) => k.tip && Math.hypot(k.tip.x - tip.x, k.tip.y - tip.y) < SAME_DART_MM)) {
        drop.add(d);
        continue;
      }
      const inFront = p.confidence < NO_TIP_SEEN ? tracker.dartsTouching(d) : [];
      if (p.confidence < HIDDEN_BELOW) inFront.push(...tracker.dartsAt(p.tip, HIDDEN_REACH_MM, d).filter((o) => !inFront.includes(o)));
      tracker.refineDart(d.id, tip, p.confidence < MODEL_SURE || inFront.length > 0);
      if (inFront.length) tracker.hide(d, inFront);
      else if (p.confidence >= HIDDEN_BELOW) tracker.learnLength(d);
      kept.push(d);
    } else if (p && kept.length > 0) drop.add(d);
  }
  if (!drop.size) return { events, answers };
  for (const d of drop) tracker.removeDart(d.id);
  const complete = tracker.visit.phase === "complete";
  return { events: events.filter((e) => !(e.type === "dart" && drop.has(e.dart)) && (complete || e.type !== "visit-complete")), answers };
}

/**
 * Did only the light change, or the number ring move? The less the model sees
 * of a dart, the fewer edges have to be where they were. A dart that the model
 * cannot see, hidden behind another one, still brings edges of its own.
 */
function nothingLanded(tracker: DartTracker, view: CanonicalView, d: TrackedDart, sure: number, after: RGBAImage): boolean {
  if (sure >= NO_TIP_SEEN) return false;
  if (sure < MODEL_ONLY_RING && onlyOnRing(view, d)) return true;
  return tracker.edgesLeft(d, after) >= (sure < MODEL_NO_DART ? SOME_EDGES : SAME_EDGES);
}

/** Does the change lie completely outside, on the number ring? */
function onlyOnRing(view: CanonicalView, d: TrackedDart): boolean {
  return d.pixels.every((i) => {
    const p = canonicalToBoard(view, (i % view.size) + 0.5, ((i / view.size) | 0) + 0.5);
    return Math.hypot(p.x, p.y) > RING_FROM_MM;
  });
}

/** The tip model's answer for one dart (canonical px), or null if there was none in time. */
async function askModel(run: RunModel, view: CanonicalView, before: RGBAImage, after: RGBAImage, dart: TrackedDart, pixels = dart.pixels): Promise<TipPrediction | null> {
  const around = boardToCanonical(view, dart.tip!);
  // never let a stuck model stop the station: give up after a few seconds
  // (and if it fails, the dart keeps its classical tip)
  const answer = predictTip(run, before, after, around, { pixels, width: after.width }).catch(() => null);
  return Promise.race([answer, new Promise<null>((r) => setTimeout(() => r(null), MODEL_TIMEOUT_MS))]);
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
