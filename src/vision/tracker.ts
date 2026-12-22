import { distanceToWire, fieldsNear, MISS, scoreAt, type NearField, type Point, type Score } from "./board";
import { canonicalToBoard, boardToCanonical, pxPerMm, type CanonicalView } from "./calibration";
import { boardColours, fieldClasses, revealsBoard, type BoardColours } from "./boardModel";
import { components, coverage, diffImages, dilate, type Component, type DiffResult } from "./diff";
import type { RGBAImage } from "./image";
import { estimateTip, groupAlongRays, mergeComponents } from "./tip";

/**
 * Turns a stream of "settled" top-down board images into darts and visits.
 *
 * A settled image is taken whenever the picture has been still for a moment
 * after something moved. Comparing it with the previous settled image and
 * with the empty board at the start of the visit tells us:
 *   - a new dart landed (small, dart-shaped change that was not there before),
 *   - darts are being pulled (known darts disappear, or a hand covers the board),
 *   - a dart that was hidden behind another one became visible while pulling,
 *   - the board is empty again (visit over, next player).
 */

export type DartSource = "auto" | "late" | "manual" | "missing";

export type TrackedDart = {
  id: number;
  /** Tip position in board millimetres; null for a dart that never showed up (miss). */
  tip: Point | null;
  score: Score;
  source: DartSource;
  /** True once the user changed the dart. */
  corrected: boolean;
  /** True when the tip lies within ~1.5 mm of a wire or the tip model was not certain: worth a second look. */
  uncertain: boolean;
  /** True when the tip model was not certain: the tip may be several mm off. */
  vague?: boolean;
  /** True once the player picked the field out of the ones offered (the tip itself is then only roughly right). */
  picked?: boolean;
  removed: boolean;
  /** Pixels of the dart in the canonical view (for removal checks). */
  pixels: Int32Array;
  /** Index of the settled frame in which the dart was found. */
  frame: number;
  /** Time (ms) of the still picture it appeared in, if the caller gave one. */
  seenAt?: number;
  /** True once the tip model measured the tip: more exact than the difference picture. */
  measured?: boolean;
  /** Debug info: dart axis in canonical px. */
  axis?: Point;
  length?: number;
};

/** How far around the tip other fields are offered: at a wire, and when the model was not certain. */
const WIRE_REACH_MM = 3.5;
const VAGUE_REACH_MM = 10;

/** The fields to offer for a dart that needs a second look (empty if it needs none). */
export function fieldChoices(d: TrackedDart): NearField[] {
  if (!d.tip || !d.uncertain || d.corrected) return [];
  const near = fieldsNear(d.tip, d.vague ? VAGUE_REACH_MM : WIRE_REACH_MM);
  return near.length > 1 ? near : [];
}

export type VisitPhase = "throwing" | "complete" | "pulling";

export type Visit = {
  id: number;
  darts: TrackedDart[];
  phase: VisitPhase;
};

export type TrackerEvent =
  | { type: "dart"; visit: Visit; dart: TrackedDart }
  | { type: "visit-complete"; visit: Visit }
  | { type: "pulling"; visit: Visit; missing: number }
  | { type: "dart-removed"; visit: Visit; dart: TrackedDart }
  /** A "dart" that vanished right after it appeared, without any pulling: it was not a dart. */
  | { type: "dart-retracted"; visit: Visit; dart: TrackedDart }
  | { type: "dart-updated"; visit: Visit; dart: TrackedDart; before: Score }
  | { type: "visit-done"; visit: Visit }
  | { type: "occluded" }
  | { type: "camera-moved" }
  /** The phone was knocked and the station lined the picture up again by itself. */
  | { type: "camera-realigned" };

export type TrackerOptions = {
  view: CanonicalView;
  /** Camera foot point in board mm (from the calibration). */
  cameraFoot: Point;
  dartsPerVisit?: number;
  /** Optional refinement of a tip estimate (e.g. by the neural network). */
  refineTip?: (frame: RGBAImage, estimate: Point, comp: Component) => Point | null;
  /** Try to tell shadows from darts (default off: best with a ring light, where there are hardly any shadows). */
  ignoreShadows?: boolean;
};

/** A "dart" that is gone again within this time was a flicker. */
const FLICKER_MS = 1500;

const MM2 = (view: CanonicalView) => pxPerMm(view) ** 2;

export class DartTracker {
  readonly view: CanonicalView;
  private foot: Point;
  private dartsPerVisit: number;
  private refineTip?: TrackerOptions["refineTip"];
  ignoreShadows: boolean;
  private empty: RGBAImage | null = null;
  private previous: RGBAImage | null = null;
  private frameIndex = 0;
  private nextDartId = 1;
  private nextVisitId = 1;
  private occludedCount = 0;
  /** Still pictures in a row with all known darts pulled but the board not quite like the empty one. */
  private quietPulled = 0;
  private classes: Uint8Array;
  private colours: BoardColours | null = null;
  private coloursOf: RGBAImage | null = null;
  visit: Visit;
  history: Visit[] = [];
  lastDiff: DiffResult | null = null;
  /** The still image the last frame was compared with (for the tip model). */
  lastBefore: RGBAImage | null = null;
  lastComponents: Component[] = [];

  constructor(opts: TrackerOptions) {
    this.view = opts.view;
    this.foot = boardToCanonical(opts.view, opts.cameraFoot);
    this.dartsPerVisit = opts.dartsPerVisit ?? 3;
    this.refineTip = opts.refineTip;
    this.ignoreShadows = opts.ignoreShadows ?? false;
    this.classes = fieldClasses(opts.view);
    this.visit = this.newVisit();
  }

  private newVisit(): Visit {
    return { id: this.nextVisitId++, darts: [], phase: "throwing" };
  }

  private diffOpts() {
    const c = this.view.size / 2;
    // Compare the whole board incl. number ring: darts there count 0 but must be seen.
    return { centre: { x: c, y: c }, radius: c - 1 };
  }

  /** The picture of the empty board that new frames are compared with. */
  get reference(): RGBAImage | null {
    return this.empty;
  }

  /** Use the given frame as the empty board (e.g. right after calibration). */
  reset(frame: RGBAImage): void {
    this.empty = frame;
    this.previous = frame;
    this.visit = this.newVisit();
    this.quietPulled = 0;
  }

  /** Feed a settled canonical frame. Returns what happened. */
  process(frame: RGBAImage, timeMs?: number): TrackerEvent[] {
    const events: TrackerEvent[] = [];
    this.frameIndex++;
    if (!this.empty || !this.previous) {
      this.reset(frame);
      return events;
    }
    const mm2 = MM2(this.view);
    this.lastBefore = this.previous;
    const dP = diffImages(this.previous, frame, { ...this.diffOpts(), detectShadows: this.ignoreShadows });
    this.lastDiff = dP;
    const compsP = components(dP.mask, dP.width, dP.height, 2);
    this.lastComponents = compsP;
    const biggest = compsP.reduce((m, c) => Math.max(m, c.area), 0) / mm2;

    // Something large in front of the board (hand, arm, person): wait.
    if (dP.changedFraction > 0.1 || biggest > 9000) {
      this.occludedCount++;
      events.push({ type: "occluded" });
      if (this.visit.phase !== "pulling" && this.visit.darts.length > 0) {
        this.startPulling(events);
      }
      if (this.occludedCount > 20) {
        // Still for a long time but very different: probably the camera moved.
        events.push({ type: "camera-moved" });
      }
      return events;
    }
    this.occludedCount = 0;
    if (dP.changedFraction < 0.00005 && compsP.length === 0 && this.visit.phase !== "pulling") {
      this.previous = frame;
      return events;
    }

    const dE = diffImages(this.empty, frame, this.diffOpts());

    // 1. Known darts that are gone now.
    let removedNow = 0;
    for (const d of [...this.visit.darts]) {
      if (d.removed || !d.pixels.length) continue;
      if (coverage(d.pixels, dE.mask) < 0.25) {
        // Gone again about a second after it appeared, while nobody was
        // pulling: a flicker (light, camera wobble), not a dart. Nobody can
        // walk to the board and pull a dart that fast. Forget it.
        const age = timeMs !== undefined && d.seenAt !== undefined ? timeMs - d.seenAt : Infinity;
        if (this.visit.phase !== "pulling" && d.source === "auto" && age < FLICKER_MS) {
          this.visit.darts = this.visit.darts.filter((x) => x !== d);
          if (this.visit.phase === "complete") this.visit.phase = "throwing";
          events.push({ type: "dart-retracted", visit: this.visit, dart: d });
          continue;
        }
        d.removed = true;
        removedNow++;
        if (this.visit.phase !== "pulling") this.startPulling(events);
        events.push({ type: "dart-removed", visit: this.visit, dart: d });
      }
    }
    // A pulled dart may have hidden the tip of another one: look again.
    if (removedNow > 0) this.refineRevealedTips(dE, events);

    // 2. New darts: changed since the previous still image AND different from the empty board.
    const added = new Uint8Array(dP.mask.length);
    for (let i = 0; i < added.length; i++) added[i] = dP.mask[i] & dE.mask[i];
    let rawNoShadow = dP.raw;
    if (dP.shadow) {
      rawNoShadow = dP.raw.slice();
      for (let i = 0; i < added.length; i++) if (dP.shadow[i]) rawNoShadow[i] = 0;
    }
    const compsA = components(added, dP.width, dP.height, 2).filter((c) => c.area / mm2 >= 1);
    const parts = nearLarge(compsA, mm2, pxPerMm(this.view));
    const groups = groupAlongRays(parts, dP.width, this.foot, 6, 90 * pxPerMm(this.view)).map(mergeComponents);
    const revealed: Int32Array[] = [];
    for (const comp of groups) {
      const areaMm = comp.area / mm2;
      if (areaMm < 25 || areaMm > 9000) continue;
      // Not a new dart but bare board where the empty picture still had
      // something (a dart that was in the board when the station started).
      if (this.revealsBoard(comp.pixels, frame)) {
        revealed.push(comp.pixels);
        continue;
      }
      // A known dart that was nudged by the new one: update it instead of adding.
      const owner = this.visit.darts.find((d) => !d.removed && overlapFraction(comp.pixels, d.pixels) > 0.7);
      if (owner) {
        owner.pixels = mergePixels(owner.pixels, comp.pixels);
        continue;
      }
      const realDarts = this.visit.darts.filter((d) => d.source !== "missing").length;
      if (realDarts >= this.dartsPerVisit) continue;
      const est = this.locateTip(comp, dP, rawNoShadow);
      let tipPx = est.tip;
      if (this.refineTip) {
        const refined = this.refineTip(frame, est.tip, comp);
        if (refined) tipPx = refined;
      }
      const tip = canonicalToBoard(this.view, tipPx.x, tipPx.y);
      const dart: TrackedDart = {
        id: this.nextDartId++,
        tip,
        score: scoreAt(tip),
        source: this.visit.phase === "pulling" ? "late" : "auto",
        corrected: false,
        uncertain: distanceToWire(tip) < 1.5,
        removed: false,
        pixels: comp.pixels,
        frame: this.frameIndex,
        seenAt: timeMs,
        axis: est.axis,
        length: est.length / pxPerMm(this.view),
      };
      this.visit.darts.push(dart);
      events.push({ type: "dart", visit: this.visit, dart });
      if (this.visit.phase === "throwing" && this.visit.darts.length >= this.dartsPerVisit) {
        this.visit.phase = "complete";
        events.push({ type: "visit-complete", visit: this.visit });
      }
    }

    for (const px of revealed) this.patchEmpty(px, frame);

    // 3. Board empty again after pulling: visit done.
    if (this.visit.phase === "pulling") {
      const present = this.visit.darts.filter((d) => !d.removed && d.pixels.length);
      const compsE = components(dE.mask, dE.width, dE.height, 3).filter((c) => {
        if (c.area / mm2 < 20) return false;
        // bare board that the empty picture did not show yet: learn it
        if (present.length === 0 && this.revealsBoard(c.pixels, frame)) {
          this.patchEmpty(c.pixels, frame);
          return false;
        }
        return true;
      });
      // All known darts pulled and the picture is quiet, but it still differs
      // a little from the old empty board (a moved surround, light change):
      // after a few such pictures take this one as the new empty board.
      if (present.length === 0 && compsE.length > 0 && dP.changedFraction < 0.002) this.quietPulled++;
      else this.quietPulled = 0;
      if (present.length === 0 && (compsE.length === 0 || this.quietPulled >= 3)) {
        this.finishVisit(events);
        this.empty = frame;
      }
    }
    this.previous = frame;
    return events;
  }

  /**
   * Tip of one new dart. Shadows that fall towards the camera would make the
   * dart look longer, so the tip is also estimated without shadow-like
   * pixels. If both disagree, the stretch in between decides: a thin line is
   * the steel point (keep it), a wide band is a shadow (drop it).
   */
  private locateTip(comp: Component, dP: DiffResult, rawNoShadow: Float32Array) {
    const ppm = pxPerMm(this.view);
    const weak = Math.max(12, dP.noise * 2.5 + 4);
    const estU = estimateTip(comp, dP.width, dP.strength, this.foot, dP.threshold, ppm, dP.raw, weak);
    const shadow = dP.shadow;
    if (!shadow) return estU;
    const kept = comp.pixels.filter((i) => !shadow[i]);
    if (kept.length < 20 * ppm * ppm) return estU;
    let sx = 0, sy = 0;
    for (const i of kept) {
      sx += i % dP.width;
      sy += (i / dP.width) | 0;
    }
    const compS: Component = { ...comp, pixels: kept, area: kept.length, cx: sx / kept.length, cy: sy / kept.length };
    const estS = estimateTip(compS, dP.width, dP.strength, this.foot, dP.threshold, ppm, rawNoShadow, weak);
    const gap = Math.hypot(estU.tip.x - estS.tip.x, estU.tip.y - estS.tip.y);
    if (gap < 3 * ppm) return estU;
    // Measure how wide the changed area is between the two candidates.
    const dx = (estU.tip.x - estS.tip.x) / gap;
    const dy = (estU.tip.y - estS.tip.y) / gap;
    const widths: number[] = [];
    const half = Math.round(6 * ppm);
    for (let t = 1; t < gap; t += 1) {
      const x = estS.tip.x + dx * t;
      const y = estS.tip.y + dy * t;
      let wcount = 0;
      for (let o = -half; o <= half; o++) {
        const xx = Math.floor(x - dy * o);
        const yy = Math.floor(y + dx * o);
        if (xx < 0 || yy < 0 || xx >= dP.width || yy >= dP.height) continue;
        if (dP.raw[yy * dP.width + xx] > weak) wcount++;
      }
      widths.push(wcount);
    }
    widths.sort((a, b) => a - b);
    const medianWidthMm = widths[Math.floor(widths.length / 2)] / ppm;
    return medianWidthMm > 3.2 ? estS : estU;
  }

  /**
   * After a dart was pulled, the tips of the remaining darts may be visible
   * for the first time. Re-measure each remaining dart along its own axis in
   * the difference to the empty board; if its tip now reaches further
   * towards the camera, it was covered before: take the new position.
   */
  private refineRevealedTips(dE: DiffResult, events: TrackerEvent[]): void {
    const ppm = pxPerMm(this.view);
    const w = dE.width;
    for (const d of this.visit.darts) {
      if (d.removed || !d.tip || !d.axis || d.corrected || d.measured || !d.pixels.length) continue;
      const tip = boardToCanonical(this.view, d.tip);
      const ax = d.axis.x, ay = d.axis.y;
      const lenPx = (d.length ?? 150) * ppm;
      const pix: number[] = [];
      const x0 = Math.max(0, Math.floor(Math.min(tip.x - ax * 80 * ppm, tip.x + ax * lenPx) - 10 * ppm));
      const x1 = Math.min(w - 1, Math.ceil(Math.max(tip.x - ax * 80 * ppm, tip.x + ax * lenPx) + 10 * ppm));
      const y0 = Math.max(0, Math.floor(Math.min(tip.y - ay * 80 * ppm, tip.y + ay * lenPx) - 10 * ppm));
      const y1 = Math.min(dE.height - 1, Math.ceil(Math.max(tip.y - ay * 80 * ppm, tip.y + ay * lenPx) + 10 * ppm));
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const i = y * w + x;
          if (!dE.mask[i]) continue;
          const rx = x + 0.5 - tip.x, ry = y + 0.5 - tip.y;
          const along = rx * ax + ry * ay;
          const perp = Math.abs(-ay * rx + ax * ry);
          if (along < -80 * ppm || along > lenPx || perp > 6 * ppm) continue;
          pix.push(i);
        }
      if (pix.length < 20) continue;
      let sx = 0, sy = 0;
      for (const i of pix) {
        sx += i % w;
        sy += (i / w) | 0;
      }
      const comp: Component = { pixels: Int32Array.from(pix), area: pix.length, minX: x0, minY: y0, maxX: x1, maxY: y1, cx: sx / pix.length, cy: sy / pix.length };
      const est = estimateTip(comp, w, dE.strength, this.foot, dE.threshold, ppm, dE.raw, Math.max(12, dE.noise * 2.5 + 4));
      const moved = (tip.x - est.tip.x) * ax + (tip.y - est.tip.y) * ay; // > 0: further towards the camera
      const side = Math.abs(-ay * (est.tip.x - tip.x) + ax * (est.tip.y - tip.y));
      if (moved > 3 * ppm && side < 5 * ppm) {
        const before = d.score;
        d.tip = canonicalToBoard(this.view, est.tip.x, est.tip.y);
        d.score = scoreAt(d.tip);
        d.uncertain = distanceToWire(d.tip) < 1.5;
        events.push({ type: "dart-updated", visit: this.visit, dart: d, before });
      }
    }
  }

  private revealsBoard(pixels: Int32Array, frame: RGBAImage): boolean {
    if (!this.empty) return false;
    if (this.coloursOf !== this.empty || !this.colours) {
      // colours of the fields barely change when the empty picture is patched
      if (!this.colours || !this.coloursOf || this.coloursOf.width !== this.empty.width) this.colours = boardColours(this.empty, this.classes);
      this.coloursOf = this.empty;
    }
    return revealsBoard(pixels, frame, this.empty, this.classes, this.colours);
  }

  /** Copy the given spot (a little enlarged) of the current picture into the empty board picture. */
  private patchEmpty(pixels: Int32Array, frame: RGBAImage): void {
    if (!this.empty) return;
    const w = this.empty.width, h = this.empty.height;
    const m = new Uint8Array(w * h);
    for (let k = 0; k < pixels.length; k++) m[pixels[k]] = 1;
    const grown = dilate(m, w, h, 4);
    const data = new Uint8ClampedArray(this.empty.data);
    for (let i = 0; i < grown.length; i++) {
      if (!grown[i]) continue;
      const o = i * 4;
      data[o] = frame.data[o];
      data[o + 1] = frame.data[o + 1];
      data[o + 2] = frame.data[o + 2];
      data[o + 3] = frame.data[o + 3];
    }
    const patched = { width: w, height: h, data };
    if (this.coloursOf === this.empty) this.coloursOf = patched;
    this.empty = patched;
  }

  private startPulling(events: TrackerEvent[]): void {
    this.visit.phase = "pulling";
    const missing = Math.max(0, this.dartsPerVisit - this.visit.darts.length);
    events.push({ type: "pulling", visit: this.visit, missing });
  }

  private finishVisit(events: TrackerEvent[]): void {
    while (this.visit.darts.length < this.dartsPerVisit) {
      this.visit.darts.push(this.missingDart());
    }
    events.push({ type: "visit-done", visit: this.visit });
    this.history.push(this.visit);
    this.visit = this.newVisit();
    this.quietPulled = 0;
  }

  private missingDart(): TrackedDart {
    return {
      id: this.nextDartId++,
      tip: null,
      score: MISS,
      source: "missing",
      corrected: false,
      uncertain: false,
      removed: true,
      pixels: new Int32Array(0),
      frame: this.frameIndex,
    };
  }

  /**
   * Manually end the visit (button "Weiter"): the current picture becomes the
   * new empty board, missing darts count 0.
   */
  forceNextVisit(frame?: RGBAImage): TrackerEvent[] {
    const events: TrackerEvent[] = [];
    this.finishVisit(events);
    if (frame) {
      this.empty = frame;
      this.previous = frame;
    } else if (this.previous) {
      this.empty = this.previous;
    }
    return events;
  }

  /** Correct a dart of the current (or a past) visit. */
  correctDart(dartId: number, tip: Point | null, score?: Score): TrackedDart | null {
    const all = [this.visit, ...this.history];
    for (const v of all) {
      const d = v.darts.find((x) => x.id === dartId);
      if (d) {
        d.tip = tip;
        d.score = score ?? (tip ? scoreAt(tip) : MISS);
        d.corrected = true;
        d.uncertain = false;
        d.picked = false;
        if (d.source === "missing" && tip) d.source = "manual";
        return d;
      }
    }
    return null;
  }

  /** The player picked one of the fields offered for an unsure dart. */
  pickField(dartId: number, field: NearField): TrackedDart | null {
    const d = [this.visit, ...this.history].flatMap((v) => v.darts).find((x) => x.id === dartId);
    if (!d) return null;
    if (field.score.label !== d.score.label) this.correctDart(dartId, field.tip, field.score);
    // if the station was right, that is no correction, but nothing may change the dart any more
    d.uncertain = false;
    d.measured = true;
    d.picked = true;
    return d;
  }

  /** Replace an automatic tip with a better automatic estimate (e.g. from the tip model). */
  refineDart(dartId: number, tip: Point, unsure = false): TrackedDart | null {
    for (const v of [this.visit, ...this.history]) {
      const d = v.darts.find((x) => x.id === dartId);
      if (!d || d.corrected) continue;
      d.measured = true;
      d.vague = unsure;
      d.tip = tip;
      d.score = scoreAt(tip);
      d.uncertain = unsure || distanceToWire(tip) < 1.5;
      return d;
    }
    return null;
  }

  /** Add a dart by hand to the current visit (one that was not detected at all). */
  addManualDart(tip: Point | null, score?: Score): TrackedDart {
    const missingIdx = this.visit.darts.findIndex((d) => d.source === "missing");
    const dart: TrackedDart = {
      id: this.nextDartId++,
      tip,
      score: score ?? (tip ? scoreAt(tip) : MISS),
      source: "manual",
      corrected: true,
      uncertain: false,
      removed: false,
      pixels: new Int32Array(0),
      frame: this.frameIndex,
    };
    if (missingIdx >= 0) this.visit.darts[missingIdx] = dart;
    else this.visit.darts.push(dart);
    if (this.visit.phase === "throwing" && this.visit.darts.length >= this.dartsPerVisit) this.visit.phase = "complete";
    return dart;
  }

  removeDart(dartId: number): void {
    this.visit.darts = this.visit.darts.filter((d) => d.id !== dartId);
    if (this.visit.phase === "complete" && this.visit.darts.length < this.dartsPerVisit) this.visit.phase = "throwing";
  }
}

/**
 * Large changes plus the smaller ones close to them. Slivers elsewhere (wires
 * and digits after a tiny shift of the camera) would otherwise chain
 * everything on the board into one big "dart".
 */
function nearLarge(comps: Component[], mm2: number, ppm: number): Component[] {
  const near = (c: Component, big: Component[], reach: number) =>
    big.some((b) => c.minX <= b.maxX + reach && c.maxX >= b.minX - reach && c.minY <= b.maxY + reach && c.maxY >= b.minY - reach);
  const flights = comps.filter((c) => c.area >= 150 * mm2);
  // pieces of a barrel or shaft may lie further from the flight than slivers are allowed to
  const parts = comps.filter((c) => c.area >= 12 * mm2 && (!flights.length || near(c, flights, 60 * ppm)));
  return comps.filter((c) => parts.includes(c) || near(c, parts, 20 * ppm));
}

function overlapFraction(a: Int32Array, b: Int32Array): number {
  if (!a.length || !b.length) return 0;
  const set = new Set(b);
  let n = 0;
  for (let k = 0; k < a.length; k++) if (set.has(a[k])) n++;
  return n / a.length;
}

function mergePixels(a: Int32Array, b: Int32Array): Int32Array {
  return Int32Array.from(new Set([...a, ...b]));
}

export function visitTotal(v: Visit): number {
  return v.darts.reduce((s, d) => s + d.score.points, 0);
}
