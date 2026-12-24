import { distanceToWire, fieldsNear, MISS, scoreAt, type NearField, type Point, type Score } from "./board";
import { canonicalToBoard, boardToCanonical, pxPerMm, type CanonicalView } from "./calibration";
import { boardColours, fieldClasses, revealsBoard, type BoardColours } from "./boardModel";
import { components, coverage, diffImages, dilate, type Component, type DiffResult } from "./diff";
import type { RGBAImage } from "./image";
import { SAME_EDGES, sameEdges } from "./light";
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
  /** How it looked when it was found. */
  look?: Look;
  /** Index of the settled frame in which the dart was found. */
  frame: number;
  /** Time (ms) of the still picture it appeared in, if the caller gave one. */
  seenAt?: number;
  /** True once the tip model measured the tip: more exact than the difference picture. */
  measured?: boolean;
  /** Ids of darts that stand right in front of the point: it is measured again once they are pulled. */
  hiddenBy?: number[];
  /** The fields such a point may lie in, behind the other dart, nearest first. */
  behind?: NearField[];
  /** True once such a point was measured after all. */
  uncovered?: boolean;
  /** Debug info: dart axis in canonical px. */
  axis?: Point;
  length?: number;
};

/** Colours of a dart (RGB per pixel, and how much each pixel may change and still count as the dart). */
type Look = { pixels: Int32Array; rgb: Uint8Array; tolerance: Uint8Array };

/** How far around the tip other fields are offered: at a wire, and when the model was not certain. */
const WIRE_REACH_MM = 3.5;
const VAGUE_REACH_MM = 10;

/** A dart hidden behind another one is guessed to go on if it looks shorter than this share of the usual length ... */
const SHORT = 0.8;
/** ... and to end at this share of it. */
const REACHES = 0.95;

/** Is the point hidden behind another dart, so that the station waits until that one is pulled? */
export function waitsForPull(d: TrackedDart): boolean {
  return !!d.hiddenBy?.length && !d.removed && !d.corrected && !d.picked;
}

/** The fields to offer for a dart that needs a second look (empty if it needs none, or if the station will soon see for itself). */
export function fieldChoices(d: TrackedDart): NearField[] {
  if (!d.tip || !d.uncertain || d.corrected || waitsForPull(d)) return [];
  const near = d.behind ?? fieldsNear(d.tip, d.vague ? VAGUE_REACH_MM : WIRE_REACH_MM);
  return near.length > 1 ? near : [];
}

export type VisitPhase = "throwing" | "complete" | "pulling";

export type Visit = {
  id: number;
  darts: TrackedDart[];
  phase: VisitPhase;
};

export type TrackerEvent =
  /** A new dart; `again`: the one of the last picture, measured once more now that it is sharp (what it counted then). */
  | { type: "dart"; visit: Visit; dart: TrackedDart; again?: Score }
  | { type: "visit-complete"; visit: Visit }
  | { type: "pulling"; visit: Visit; missing: number }
  | { type: "dart-removed"; visit: Visit; dart: TrackedDart }
  /** A "dart" that vanished right after it appeared, without any pulling: it was not a dart. */
  | { type: "dart-retracted"; visit: Visit; dart: TrackedDart }
  /** A better look changed a dart; `uncovered`: its point was hidden until the dart in front was pulled. */
  | { type: "dart-updated"; visit: Visit; dart: TrackedDart; before: Score; uncovered?: boolean }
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

/**
 * A dart may be photographed while it still trembles, or while the camera
 * blends it in: translucent and blurred. If its spot changes once more within
 * this time, it is the same dart, only sharp now.
 */
const LANDING_MS = 1200;
/** Such a change stays this close (mm) to the first picture of the dart ... */
const LANDING_MM = 3;
/** ... with at least this share of its pixels. */
const LANDING_SHARE = 0.8;

/** Smaller changes (mm²) are no darts. */
const MIN_DART_MM2 = 25;

/** So much of a dart (mm) can be behind another one, and so far from the visible part that one may begin. */
const MAX_HIDDEN_MM = 60;
const HIDDEN_GAP_MM = 8;
/** Darts lean to the side: the line to the camera may pass this far (mm) beside the covering dart. */
const BESIDE_MM = 5;

/** A pulled dart covered a little more (mm) than the pixels it changed clearly. */
const COVER_MARGIN_MM = 3;

/** No dart, not even with its shadow, covers more of the picture than this. */
const MAX_DART_MM2 = 6000;

/** Flares of the shiny number ring are small; a larger change is worth a look in any case. */
const MAX_FLARE_MM2 = 500;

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
  /** The darts that landed last, when, and the picture before. */
  private landing: { darts: TrackedDart[]; at: number; before: RGBAImage } | null = null;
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
    this.landing = null;
  }

  /** The same empty board in a better lined up picture: compare new pictures with this one. The visit goes on. */
  rebase(frame: RGBAImage): void {
    this.empty = frame;
    this.previous = frame;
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
    const removedNow: TrackedDart[] = [];
    const pulled = this.pulledFromFront(frame, dE.mask);
    for (const d of [...this.visit.darts]) {
      if (d.removed || !d.pixels.length) continue;
      if (coverage(d.pixels, dE.mask) < 0.25 || pulled.has(d)) {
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
        removedNow.push(d);
        if (this.visit.phase !== "pulling") this.startPulling(events);
        events.push({ type: "dart-removed", visit: this.visit, dart: d });
      }
    }
    // A pulled dart may have hidden the tip of another one: look again.
    const uncovered = this.uncovered();
    if (removedNow.length > 0) {
      // what shows up where it was belongs to the dart behind it, not to a new one
      for (const d of uncovered) d.pixels = this.areaOf(d, dE.mask) ?? d.pixels;
      this.refineRevealedTips(dE, removedNow, events);
    }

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
    if (timeMs !== undefined && !events.length && this.stillLanding(groups, timeMs)) return this.lookAgain(frame, timeMs);
    const before = this.previous;
    const revealed: Int32Array[] = [];
    for (const comp of groups) {
      const areaMm = comp.area / mm2;
      if (areaMm < MIN_DART_MM2 || areaMm > 9000) continue;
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
      // The rest of a dart whose front part was hidden until now.
      const behind = this.visit.darts.find((d) => (d.uncovered || uncovered.includes(d)) && !d.removed && this.sameRay(d.pixels, comp));
      if (behind) {
        behind.pixels = mergePixels(behind.pixels, comp.pixels);
        continue;
      }
      // Nothing landed there, only the light changed (on the board or on a dart that is in it).
      if (this.onlyLight(comp.pixels, frame, this.empty) || this.onlyLight(comp.pixels, frame, this.previous)) continue;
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
        look: lookOf(frame, this.previous, comp.pixels),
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
    const landed = events.flatMap((e) => (e.type === "dart" ? [e.dart] : []));
    if (landed.length && timeMs !== undefined) this.landing = { darts: landed, at: timeMs, before };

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
        return !this.onlyLight(c.pixels, frame, this.empty);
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

  /** Is one of the changes a dart that appeared only a moment ago and looks different now? */
  private stillLanding(changes: Component[], timeMs: number): boolean {
    const l = this.landing;
    if (!l || timeMs < l.at || timeMs - l.at > LANDING_MS || this.visit.phase === "pulling") return false;
    l.darts = l.darts.filter((d) => this.visit.darts.includes(d) && !d.removed);
    if (!l.darts.length || l.darts.some((d) => d.corrected || d.picked)) return false;
    const { width: w, height: h } = l.before;
    const place = new Uint8Array(w * h);
    for (const d of l.darts) for (const i of d.pixels) place[i] = 1;
    const near = dilate(place, w, h, Math.round(LANDING_MM * pxPerMm(this.view)));
    return changes.some((c) => c.area >= MIN_DART_MM2 * MM2(this.view) && coverage(c.pixels, near) >= LANDING_SHARE);
  }

  /** Forget the first, blurred picture of the darts that landed last and find them anew in this one. */
  private lookAgain(frame: RGBAImage, timeMs: number): TrackerEvent[] {
    const { darts, at, before } = this.landing!;
    const complete = this.visit.phase === "complete";
    for (const d of darts) this.removeDart(d.id);
    this.landing = null;
    this.previous = before;
    const events = this.process(frame, timeMs).filter((e) => !complete || e.type !== "visit-complete");
    const landing = this.landing as DartTracker["landing"];
    if (landing) landing.at = at;
    for (const dart of darts) {
      const share = (e: TrackerEvent) => (e.type === "dart" && !e.again ? overlapFraction(dart.pixels, e.dart.pixels) : 0);
      const e = events.reduce((a, b) => (share(b) > share(a) ? b : a), events[0]);
      if (e?.type === "dart" && share(e) > 0) {
        e.dart.id = dart.id;
        e.dart.seenAt = dart.seenAt;
        e.again = dart.score;
      } else events.push({ type: "dart-retracted", visit: this.visit, dart });
    }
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
   * towards the camera, and the pulled dart was in front of that stretch, it
   * was covered before: take the new position.
   */
  private refineRevealedTips(dE: DiffResult, pulled: TrackedDart[], events: TrackerEvent[]): void {
    const ppm = pxPerMm(this.view);
    const w = dE.width;
    const place = new Uint8Array(dE.mask.length);
    for (const o of pulled) for (const i of o.pixels) place[i] = 1;
    const covered = dilate(place, w, dE.height, Math.round(COVER_MARGIN_MM * ppm));
    for (const d of this.visit.darts) {
      if (d.removed || !d.tip || !d.axis || d.corrected || d.measured || !d.pixels.length) continue;
      const tip = boardToCanonical(this.view, d.tip);
      // what belongs to the darts beside it does not make it longer
      const beside = new Set(this.others(d).flatMap((o) => Array.from(o.pixels)));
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
          if (!dE.mask[i] || beside.has(i)) continue;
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
      if (moved > 3 * ppm && side < 5 * ppm && shareAlong(tip, est.tip, covered, w) > 0.7) {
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

  /** Does this spot show the same as in the earlier picture, only in other light (a clip of the number ring that flares up)? */
  private onlyLight(pixels: Int32Array, frame: RGBAImage, earlier: RGBAImage | null): boolean {
    if (!earlier || pixels.length > MAX_FLARE_MM2 * MM2(this.view)) return false;
    // a dart that reaches beyond the picture shows only its rear end: too little to go by
    const w = this.view.size, edge = w / 2 - 6;
    if (pixels.some((i) => Math.hypot((i % w) + 0.5 - w / 2, ((i / w) | 0) + 0.5 - w / 2) > edge)) return false;
    return sameEdges(earlier, frame, pixels) >= SAME_EDGES;
  }

  /** How well the edges in the place of this dart match the picture without it: this visit's empty board or the last picture (1 = all the same). */
  edgesLeft(d: TrackedDart, frame: RGBAImage): number {
    return Math.max(...[this.empty, d.source === "late" ? null : this.lastBefore].map((earlier) => (earlier ? sameEdges(earlier, frame, d.pixels) : 0)));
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

  /** Do these pixels and the change lie on one line from the camera, like the parts of one dart? */
  private sameRay(pixels: Int32Array, comp: Component): boolean {
    const w = this.view.size;
    let cx = 0, cy = 0;
    for (const i of pixels) {
      cx += (i % w) / pixels.length;
      cy += ((i / w) | 0) / pixels.length;
    }
    return groupAlongRays([{ ...comp, pixels, area: pixels.length, cx, cy }, comp], w, this.foot, 0, 40 * pxPerMm(this.view)).length === 1;
  }

  /**
   * Darts that stood in front of a hidden point and were pulled. The dart
   * behind may fill most of their place, so "is it like the empty board" does
   * not tell; but they do not look like themselves any more, and the dart
   * behind does.
   */
  private pulledFromFront(frame: RGBAImage, mask: Uint8Array): Set<TrackedDart> {
    const res = new Set<TrackedDart>();
    for (const d of this.visit.darts.filter(waitsForPull)) {
      const front = this.visit.darts.filter((o) => d.hiddenBy!.includes(o.id) && !o.removed && !looksTheSame(o, frame, 0.3));
      if (front.length && looksTheSame(d, frame, 0.6) && this.areaOf(d, mask, front)) front.forEach((o) => res.add(o));
    }
    return res;
  }

  /** Darts whose point was hidden and whose covering darts are all pulled. */
  uncovered(): TrackedDart[] {
    return this.visit.darts.filter((d) => waitsForPull(d) && d.hiddenBy!.every((id) => !this.visit.darts.some((o) => o.id === id && !o.removed)));
  }

  /** The other darts in the board that have a pixel within `reachMm` of the given point (canonical px). */
  dartsAt(p: Point, reachMm: number, except: TrackedDart): TrackedDart[] {
    const w = this.view.size, r = reachMm * pxPerMm(this.view);
    return this.others(except).filter((o) => o.pixels.some((i) => Math.hypot((i % w) + 0.5 - p.x, ((i / w) | 0) + 0.5 - p.y) < r));
  }

  /** The other darts in the board that touch the visible part of this one. */
  dartsTouching(d: TrackedDart): TrackedDart[] {
    const w = this.view.size;
    const m = new Uint8Array(w * w);
    for (const i of d.pixels) m[i] = 1;
    const around = dilate(m, w, w, 3);
    return this.others(d).filter((o) => o.pixels.some((i) => around[i]));
  }

  /** Where a dart begins (its flight) and which way it points, in board mm, from what is seen of it. */
  private flightOf(d: TrackedDart): { end: Point; dir: Point } | null {
    const w = this.view.size;
    if (d.pixels.length < 20) return null;
    const pts = Array.from(d.pixels, (i) => canonicalToBoard(this.view, (i % w) + 0.5, ((i / w) | 0) + 0.5));
    const mx = pts.reduce((a, p) => a + p.x, 0) / pts.length, my = pts.reduce((a, p) => a + p.y, 0) / pts.length;
    let xx = 0, xy = 0, yy = 0;
    for (const p of pts) {
      xx += (p.x - mx) ** 2;
      xy += (p.x - mx) * (p.y - my);
      yy += (p.y - my) ** 2;
    }
    const a = 0.5 * Math.atan2(2 * xy, xx - yy);
    // a dart points towards the camera
    const foot = canonicalToBoard(this.view, this.foot.x, this.foot.y);
    const s = Math.cos(a) * (foot.x - mx) + Math.sin(a) * (foot.y - my) < 0 ? -1 : 1;
    const dir = { x: s * Math.cos(a), y: s * Math.sin(a) };
    const along = pts.map((p) => (p.x - mx) * dir.x + (p.y - my) * dir.y).sort((p, q) => p - q);
    const from = along[Math.floor(along.length * 0.01)];
    return { end: { x: mx + dir.x * from, y: my + dir.y * from }, dir };
  }

  /** How long darts look from here (mm, flight to point), learned from the ones that were seen well. */
  private readonly lengths: number[] = [];

  /** The point of this dart was seen well: remember how long it looks. */
  learnLength(d: TrackedDart): void {
    const f = d.tip && this.flightOf(d);
    if (!f) return;
    this.lengths.push((d.tip!.x - f.end.x) * f.dir.x + (d.tip!.y - f.end.y) * f.dir.y);
    if (this.lengths.length > 30) this.lengths.shift();
  }

  /**
   * Much less of a dart is seen than of the others: its point lies further on,
   * where a dart of the usual length would end. Null if nothing is missing.
   */
  private pointBehind(d: TrackedDart): Point | null {
    const f = d.tip && this.flightOf(d);
    if (!f || this.lengths.length < 3) return null;
    const usual = [...this.lengths].sort((a, b) => a - b)[this.lengths.length >> 1];
    const seen = (d.tip!.x - f.end.x) * f.dir.x + (d.tip!.y - f.end.y) * f.dir.y;
    if (seen > SHORT * usual) return null;
    return { x: f.end.x + f.dir.x * REACHES * usual, y: f.end.y + f.dir.y * REACHES * usual };
  }

  /** The point of `d` is behind these darts: wait until they are pulled. */
  hide(d: TrackedDart, inFront: TrackedDart[]): void {
    if (!d.tip || !inFront.length) return;
    d.hiddenBy = inFront.map((o) => o.id);
    // seen from the camera the dart goes on towards it, as far as the other darts cover it
    const w = this.view.size, ppm = pxPerMm(this.view);
    const cover = new Uint8Array(w * w);
    for (const o of inFront) for (const i of o.pixels) cover[i] = 1;
    const free = dilate(cover, w, w, Math.round(BESIDE_MM * ppm));
    const p = boardToCanonical(this.view, d.tip);
    const far = Math.hypot(this.foot.x - p.x, this.foot.y - p.y) || 1;
    const fields = new Map(fieldsNear(d.tip, WIRE_REACH_MM).map((f) => [f.score.label, f]));
    for (let mm = 1; mm <= MAX_HIDDEN_MM; mm++) {
      const x = p.x + ((this.foot.x - p.x) / far) * mm * ppm, y = p.y + ((this.foot.y - p.y) / far) * mm * ppm;
      if (x < 0 || y < 0 || x >= w || y >= w || (mm > HIDDEN_GAP_MM && !free[(y | 0) * w + (x | 0)])) break;
      const tip = canonicalToBoard(this.view, x, y);
      const score = scoreAt(tip);
      if (!fields.has(score.label)) fields.set(score.label, { score, tip, distance: mm });
    }
    d.behind = [...fields.values()].sort((a, b) => a.distance - b.distance).slice(0, 4);
    // the best guess, in case all darts are pulled at once and the point is never seen
    const tip = this.pointBehind(d);
    if (tip) {
      d.tip = tip;
      d.score = scoreAt(tip);
    }
  }

  private others(d: TrackedDart): TrackedDart[] {
    return this.visit.darts.filter((o) => o !== d && !o.removed && o.pixels.length > 0);
  }

  /**
   * Everything that belongs to this dart now: its known pixels and what is
   * changed next to them, up to the other darts. Null if that is too large
   * for a dart (a hand in the picture).
   */
  private areaOf(d: TrackedDart, mask: Uint8Array, gone: TrackedDart[] = []): Int32Array | null {
    const w = this.view.size;
    // 0 free to take, 1 taken
    const state = new Uint8Array(mask.length);
    for (const o of this.others(d)) if (!gone.includes(o)) for (const i of o.pixels) state[i] = 1;
    const res: number[] = [];
    const add = (i: number) => {
      if (state[i]) return;
      state[i] = 1;
      res.push(i);
    };
    for (const i of d.pixels) {
      state[i] = 0;
      if (mask[i]) add(i);
    }
    // step over gaps of one pixel, so thin parts stay connected
    for (let k = 0; k < res.length; k++) {
      const x = res[k] % w, y = (res[k] / w) | 0;
      for (let v = Math.max(0, y - 2); v <= Math.min(w - 1, y + 2); v++)
        for (let u = Math.max(0, x - 2); u <= Math.min(w - 1, x + 2); u++) if (mask[v * w + u]) add(v * w + u);
    }
    return res.length <= MAX_DART_MM2 * MM2(this.view) ? Int32Array.from(res) : null;
  }

  /** The current picture as it would look without this dart (what is behind it comes from the empty board). */
  withoutDart(frame: RGBAImage, d: TrackedDart, pixels = d.pixels, gone: TrackedDart[] = []): RGBAImage {
    if (!this.empty) return frame;
    const w = frame.width, h = frame.height;
    const m = new Uint8Array(w * h);
    for (const i of pixels) m[i] = 1;
    // the steel point may be too faint to count as changed, so clear a wide margin
    const clear = dilate(m, w, h, 24);
    for (const o of this.others(d)) if (!gone.includes(o)) for (const i of o.pixels) if (!m[i]) clear[i] = 0;
    const data = new Uint8ClampedArray(frame.data);
    for (let i = 0; i < clear.length; i++) if (clear[i]) data.set(this.empty.data.subarray(i * 4, i * 4 + 4), i * 4);
    return { width: w, height: h, data };
  }

  /**
   * Look at a picture taken while darts are being pulled: which hidden point
   * is free now? The dart in front is gone, the dart itself is still there and
   * no hand is near it. Changes nothing.
   */
  peek(frame: RGBAImage): { dart: TrackedDart; pixels: Int32Array; before: RGBAImage }[] {
    const waiting = this.visit.darts.filter(waitsForPull);
    if (!this.empty || !waiting.length) return [];
    const dE = diffImages(this.empty, frame, this.diffOpts());
    return waiting.flatMap((dart) => {
      const front = this.visit.darts.filter((o) => dart.hiddenBy!.includes(o.id));
      if (!looksTheSame(dart, frame, 0.6) || front.some((o) => !o.removed && looksTheSame(o, frame, 0.3))) return [];
      const pixels = this.areaOf(dart, dE.mask, front);
      return pixels ? [{ dart, pixels, before: this.withoutDart(frame, dart, pixels, front) }] : [];
    });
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
    // no more chance to see a hidden point: ask the player
    for (const d of this.visit.darts) d.hiddenBy = undefined;
    events.push({ type: "visit-done", visit: this.visit });
    this.history.push(this.visit);
    this.visit = this.newVisit();
    this.quietPulled = 0;
    this.landing = null;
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
        d.hiddenBy = undefined;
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
      d.behind = undefined;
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

function lookOf(frame: RGBAImage, before: RGBAImage, pixels: Int32Array): Look {
  const rgb = new Uint8Array(pixels.length * 3), tolerance = new Uint8Array(pixels.length);
  pixels.forEach((i, k) => {
    let d = 0;
    for (let c = 0; c < 3; c++) {
      rgb[3 * k + c] = frame.data[4 * i + c];
      d += Math.abs(frame.data[4 * i + c] - before.data[4 * i + c]);
    }
    // closer to the dart than to what was there before, with room for noise and light
    tolerance[k] = Math.max(12, Math.min(60, d / 2));
  });
  return { pixels, rgb, tolerance };
}

/** Does at least this share of the dart's pixels still look as when it was found? */
function looksTheSame(d: TrackedDart, frame: RGBAImage, share: number): boolean {
  if (!d.look) return false;
  const { pixels, rgb, tolerance } = d.look;
  let same = 0;
  for (let k = 0; k < pixels.length; k++) {
    const o = pixels[k] * 4;
    if (Math.abs(frame.data[o] - rgb[3 * k]) + Math.abs(frame.data[o + 1] - rgb[3 * k + 1]) + Math.abs(frame.data[o + 2] - rgb[3 * k + 2]) <= tolerance[k]) same++;
  }
  return same >= share * pixels.length;
}

/** Share of the way from a to b (canonical px) that lies in the mask. */
function shareAlong(a: Point, b: Point, mask: Uint8Array, w: number): number {
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y)));
  let inside = 0;
  for (let k = 1; k <= n; k++) if (mask[Math.floor(a.y + ((b.y - a.y) * k) / n) * w + Math.floor(a.x + ((b.x - a.x) * k) / n)]) inside++;
  return inside / n;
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
