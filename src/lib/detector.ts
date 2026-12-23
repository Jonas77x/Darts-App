"use client";

/**
 * The camera station without a screen: camera, watchdog, zoom, board position,
 * the live loop and corrections. The station page and the scoring screens show
 * it and act on what it saw.
 *
 * There is one detector per phone. It outlives the page that shows it, so the
 * camera and the board position stay when one match follows another.
 */
import { useSyncExternalStore } from "react";
import type { NearField, Point, Score } from "@/vision/board";
import { calibrate, validateCalibration, type Calibration, type CanonicalView } from "@/vision/calibration";
import type { RGBAImage } from "@/vision/image";
import { closestTurn, StationPipeline } from "@/vision/pipeline";
import { visitTotal, waitsForPull, type TrackedDart, type TrackerEvent, type Visit } from "@/vision/tracker";
import { autoCalibrate, GOOD_QUALITY, MIN_QUALITY } from "@/vision/autocalib";
import { refineBoard } from "@/vision/snap";
import type { RunModel } from "@/vision/tipModel";
import { nextZoom, zoomToFit } from "@/vision/zoom";
import { callerLang, say } from "./caller";
import { CameraWatch, clockMs, FrameGrabber, keepAwake, largestPicture, setZoom, startCamera, stopCamera, zoomRange, type ZoomRange } from "./camera";
import { loadCalibration, loadOptions, loadStats, saveCalibration, saveStats, type Stats } from "./settings";
import { log } from "./stationLog";
import { configureUpload, sendDart, sendLog, sendReport } from "./stationUpload";
import { loadTipModel } from "./tipModelBrowser";
import { saveVisitSample } from "./trainingCapture";
import { countSamples } from "./trainingStore";

export type DetectorPhase = "off" | "starting" | "auto" | "calibrate" | "live" | "error";

/** A visit as the screens show it. Its id is unique, also after the station started again with a new board position. */
export type VisitView = { id: number; darts: TrackedDart[]; phase: Visit["phase"]; total: number; done: boolean; corrected: boolean };

/** Everything the correction dialog needs, captured when it opens. */
export type Correcting = { visitId: number; dart: TrackedDart | null; image: RGBAImage | null; view: CanonicalView; others: Point[] };

export type DetectorState = {
  phase: DetectorPhase;
  error: string | null;
  cal: Calibration | null;
  current: VisitView | null;
  /** Finished visits, oldest first. */
  done: VisitView[];
  status: string;
  notice: string | null;
  moving: boolean;
  diag: { settles: number; noise: number; brightness: number; darts: number };
  stats: Stats;
  samples: number;
  modelState: "loading" | "ready" | "none";
  zoom: ZoomRange | null;
  zoomSupported: boolean | null;
  autoZoom: boolean;
  /** Bumped when the zoom changes: the setup then looks for the board afresh. */
  zoomGen: number;
  cameraInfo: { restarts: number; reason: string } | null;
  /** Points of the board found during setup, for the live picture. */
  setupPoints: Point[] | null;
  /** Picture and start points of the manual 4-point screen. */
  calFrame: RGBAImage | null;
  manualStart: Point[] | null;
  /** The game looks for the board without asking; null while a person sets it up. */
  search: "searching" | "found" | "notfound" | null;
  /** What to improve about the picture ("Handy näher heran"), from the last search. */
  hint: string | null;
  /** True for a moment after the station has locked on to the board: the ring then lights up green. */
  ready: boolean;
};

const TICK_MS = 80;
/** While a hidden point is waited for, look this often (ms) between two still pictures. */
const PEEK_MS = 400;
const SMALL_WIDTH = 320;
/** How often the camera is checked for a frozen picture. */
const WATCH_MS = 500;
/** Ticks after a camera restart before still pictures count again (light and focus settle). */
const WARMUP_TICKS = 15;
/** After several restarts in a short time, wait at least this long before the next one. */
const RESTART_BACKOFF_MS = 20000;
const ZOOM_KEY = "darts.station.zoom";
/** Visits of one pipeline are numbered from 1; every new pipeline starts at the next multiple of this. */
const GENERATION = 100000;
/** Looking for the board without asking: pause between two searches, and what counts as the same place twice. */
const SEARCH_MS = 700;
const SAME_PLACE = 0.005;
/** When one of the two checks (quality, exact fit) keeps failing, the other is enough after this many searches that agree. */
const PATIENCE = 6;
/** How long the ring of the board shines green once the board is found. */
export const GLOW_MS = 1800;
const READY = "Bereit – wirf!";

function storedZoom(): number {
  const z = Number(typeof localStorage === "undefined" ? NaN : localStorage.getItem(ZOOM_KEY));
  return Number.isFinite(z) && z > 0 ? z : 1;
}

const START: DetectorState = {
  phase: "off",
  error: null,
  cal: null,
  current: null,
  done: [],
  status: READY,
  notice: null,
  moving: false,
  diag: { settles: 0, noise: 0, brightness: 0, darts: 0 },
  stats: { visits: 0, visitsCorrected: 0, darts: 0, dartsCorrected: 0 },
  samples: 0,
  modelState: "loading",
  zoom: null,
  zoomSupported: null,
  autoZoom: true,
  zoomGen: 0,
  cameraInfo: null,
  setupPoints: null,
  calFrame: null,
  manualStart: null,
  search: null,
  hint: null,
  ready: false,
};

/** What to do about a point hidden behind another dart, or null if there is none. */
export function pullHint(v: Pick<Visit, "phase" | "darts">): { shown: string; spoken: string } | null {
  if (v.phase === "throwing") return null;
  const hidden = v.darts.findIndex(waitsForPull);
  if (hidden < 0) return null;
  const front = v.darts.filter((d) => v.darts[hidden].hiddenBy!.includes(d.id) && !d.removed);
  if (!front.length) return null;
  const nr = front.map((d) => v.darts.indexOf(d) + 1);
  return {
    shown: `Spitze von Dart ${hidden + 1} verdeckt – zieh zuerst nur ${front.map((d, i) => `Dart ${nr[i]} (${d.score.label})`).join(" und ")}`,
    spoken: callerLang() === "de" ? `Dart ${hidden + 1} verdeckt. Zuerst Dart ${nr.join(" und ")} ziehen.` : `Dart ${hidden + 1} is hidden. Pull dart ${nr.join(" and ")} first.`,
  };
}

export type DetectorListener = (events: TrackerEvent[], visit: (v: Visit) => VisitView) => void;

export class Detector {
  /** The live camera picture. A screen shows it with `showVideo`; otherwise it is parked almost invisibly. */
  readonly video: HTMLVideoElement;
  pipeline: StationPipeline | null = null;
  readonly sessionId = `s${Date.now().toString(36)}`;

  private state: DetectorState = START;
  private subs = new Set<() => void>();
  private listeners = new Set<DetectorListener>();
  private stream: MediaStream | null = null;
  private smallGrab = new FrameGrabber();
  private fullGrab = new FrameGrabber();
  private busy = false;
  /** Ticks a still picture has been running (watchdog). */
  private busyTicks = 0;
  private restarting = false;
  private watch: CameraWatch | null = null;
  private watchTimer: number | null = null;
  /** Watch checks a restart has been waiting for the caller to finish speaking. */
  private speechWait = 0;
  /** Ticks left after a camera restart before still pictures count again. */
  private warmup = 0;
  /** Times of recent camera restarts (to slow down when they come one after another). */
  private restarts: number[] = [];
  /** Times for the tracker: the video clock starts at 0 again after a camera restart. */
  private clockBase = 0;
  private lastClock = 0;
  /** When the zoom was last changed by itself during setup (old board positions are ignored for a moment). */
  private zoomedAt = 0;
  /** Ticks since the last camera picture sent to Claude. */
  private pictureTicks = 0;
  /** Ticks for which the camera picture has had another size (phone turned). */
  private sizeChangedTicks = 0;
  private tipModel: RunModel | null = null;
  private timer: number | null = null;
  private wake: { release: () => void } | null = null;
  private lastRealignPicture = -1e9;
  private lastRelocate = -1;
  /** When the station last looked for a hidden point while something moved. */
  private lastPeek = -1e9;
  /** When the last movement in the picture began. */
  private movedAt = 0;
  /** The visit for which it was said which dart to pull first. */
  private hinted: Visit | null = null;
  /** Visit id -> frame index whose image holds all its darts (for training data). */
  private visitFrame = new Map<number, number>();
  private savedVisits = new Map<number, string>();
  private generation = 0;
  /** Finished visits of earlier pipelines. */
  private carried: VisitView[] = [];
  /** Bumped by stop(): a start still waiting for the camera then gives up. */
  private run = 0;
  private offTimer: number | null = null;
  private handsFree = false;
  private searchRun = 0;

  constructor() {
    this.video = document.createElement("video");
    this.video.playsInline = true;
    this.video.muted = true;
    this.park();
    configureUpload(loadOptions().shareWithClaude, this.sessionId);
    this.state = { ...START, stats: loadStats() };
    countSamples().then((samples) => this.set({ samples })).catch(() => {});
    void loadTipModel().then((m) => {
      this.tipModel = m;
      if (this.pipeline) this.pipeline.tipModel = m;
      this.set({ modelState: m ? "ready" : "none" });
    });
  }

  // ------------------------------------------------------------------ state

  readonly subscribe = (cb: () => void) => {
    this.subs.add(cb);
    return () => void this.subs.delete(cb);
  };

  readonly snapshot = () => this.state;

  /** Called with everything the tracker reports, after the state was brought up to date. */
  onEvents(cb: DetectorListener) {
    this.listeners.add(cb);
    return () => void this.listeners.delete(cb);
  }

  private set(p: Partial<DetectorState>) {
    const keys = Object.keys(p) as (keyof DetectorState)[];
    if (keys.every((k) => Object.is(this.state[k], p[k]))) return;
    this.state = { ...this.state, ...p };
    for (const cb of this.subs) cb();
  }

  flash = (msg: string) => {
    this.set({ notice: msg });
    window.setTimeout(() => {
      if (this.state.notice === msg) this.set({ notice: null });
    }, 4000);
  };

  // ------------------------------------------------------------------ video element

  /** Never display:none: iOS stops delivering frames for hidden videos. */
  private park() {
    this.video.className = "pointer-events-none fixed left-0 top-0 h-[2px] w-[2px] opacity-[0.01]";
    document.body.append(this.video);
  }

  /** Put the live picture into a box on the screen; returns how to take it out again. */
  showVideo(host: HTMLElement, className: string) {
    this.video.className = className;
    host.prepend(this.video);
    this.replay();
    return () => {
      if (this.video.parentElement !== host) return;
      this.park();
      this.replay();
    };
  }

  /** Moving a video on the page pauses it. */
  private replay() {
    if (this.stream && this.video.paused) this.video.play().catch(() => {});
  }

  // ------------------------------------------------------------------ camera

  /**
   * Start the camera (or go on with the running one). A stored board position is
   * used when the board is still there; otherwise the setup opens. With
   * `handsFree` nobody has to confirm anything: the station takes the board as
   * soon as it is sure.
   */
  async start(handsFree = false) {
    this.keep();
    this.handsFree = handsFree;
    if (this.state.phase === "auto") this.openAutoSetup(!handsFree);
    if (this.state.phase !== "off" && this.state.phase !== "error") return;
    const run = ++this.run;
    this.set({ phase: "starting", error: null });
    try {
      const video = this.video;
      const stream = await startCamera(video, undefined, storedZoom());
      if (run !== this.run) {
        stopCamera(stream);
        return;
      }
      this.stream = stream;
      const range = zoomRange(stream);
      this.set({ zoom: range, zoomSupported: range !== null });
      log("camera-start", { video: [video.videoWidth, video.videoHeight], zoom: range, largest: largestPicture(stream) });
      this.startWatch();
      this.wake = await keepAwake();
      const stored = loadCalibration();
      if (stored && stored.width === video.videoWidth && stored.height === video.videoHeight) {
        const c = calibrate(stored.points, stored.width, stored.height);
        if (!validateCalibration(c)) {
          // Still the same place? Its rings and wires tell at once; if not, look for the board.
          await new Promise((r) => setTimeout(r, 400));
          if (run !== this.run) return;
          const exact = refineBoard(this.fullGrab.grab(video), stored.points);
          log("start-check", { stored: stored.points, ok: exact.ok, shift: exact.shift, rest: exact.rest });
          if (exact.ok) {
            this.beginLive(calibrate(exact.points, stored.width, stored.height));
            return;
          }
        }
      }
      this.openAutoSetup();
    } catch (e) {
      if (run !== this.run) return;
      this.set({ error: e instanceof Error ? e.message : String(e), phase: "error" });
    }
  }

  /** Turn the camera off. */
  stop() {
    this.keep();
    this.run++;
    this.stopLoop();
    if (this.watchTimer !== null) window.clearInterval(this.watchTimer);
    this.watchTimer = null;
    this.watch?.stop();
    this.watch = null;
    stopCamera(this.stream);
    this.stream = null;
    this.video.srcObject = null;
    this.wake?.release();
    this.wake = null;
    this.carry();
    this.pipeline = null;
    this.set({ phase: "off", current: null, setupPoints: null, calFrame: null, moving: false });
  }

  /** The screen closed: turn the camera off soon, unless another one opens (the next match). */
  stopSoon(ms = 20000) {
    this.keep();
    this.offTimer = window.setTimeout(() => this.stop(), ms);
  }

  private keep() {
    if (this.offTimer !== null) window.clearTimeout(this.offTimer);
    this.offTimer = null;
  }

  /** Look for the board. `asking`: a person watches and confirms. */
  openAutoSetup(asking = !this.handsFree) {
    this.stopLoop();
    this.setAutoZoom(true);
    // start wide, so a board that is partly out of the picture is found too; the zoom then follows the board
    const range = zoomRange(this.stream);
    if (range && range.value > range.min) void this.changeZoom(range.min);
    this.set({ phase: "auto", search: asking ? null : "searching", hint: null, calFrame: null });
    if (!asking) void this.searchBoard();
  }

  /** Hands-free setup: search until the board was found twice at the same place, then start. */
  private async searchBoard() {
    const id = ++this.searchRun;
    const mine = () => id === this.searchRun && this.state.phase === "auto" && this.state.search !== null;
    const stored = loadCalibration();
    let last: Point[] | null = null;
    let agreed = 0;
    let misses = 0;
    while (mine()) {
      await new Promise((r) => setTimeout(r, SEARCH_MS));
      if (!mine()) return;
      let frame: RGBAImage;
      let found: ReturnType<typeof autoCalibrate>;
      try {
        frame = this.grabStill();
        found = autoCalibrate(frame);
      } catch {
        // no picture right now (the camera is restarting)
        continue;
      }
      if (!found || found.quality < MIN_QUALITY) {
        last = null;
        agreed = 0;
        if (++misses >= 3) {
          this.set({ search: "notfound", hint: null });
          this.onSetupPoints(null);
        }
        continue;
      }
      misses = 0;
      let points = found.points;
      if (stored && stored.width === frame.width && stored.height === frame.height) {
        // the numbers may have been turned by hand before (the colours repeat every 36°)
        const before = calibrate(stored.points, stored.width, stored.height);
        if (!validateCalibration(before)) points = closestTurn(points, before.boardToImage);
      }
      const exact = refineBoard(frame, points);
      points = exact.points;
      this.set({ search: "found", hint: found.checks.find((c) => !c.ok && c.label !== "Felder")?.text ?? null });
      const zoomed = this.zoomedAt;
      this.onSetupPoints(points);
      const prev = last;
      const same = prev !== null && Math.max(...points.map((q, i) => Math.hypot(q.x - prev[i].x, q.y - prev[i].y))) < SAME_PLACE * frame.width;
      agreed = same ? agreed + 1 : 0;
      last = points;
      // the picture is still settling right after a zoom
      if (!same || zoomed !== this.zoomedAt || clockMs() - this.zoomedAt < 2000) continue;
      const good = found.quality >= GOOD_QUALITY;
      if ((good && exact.ok) || (agreed >= PATIENCE && (good || exact.ok))) this.acceptCalibration(points, frame);
    }
  }

  /** Leave the setup and go on with the board position from before. */
  cancelSetup() {
    if (this.state.cal) this.beginLive(this.state.cal);
  }

  // ------------------------------------------------------------------ zoom

  setAutoZoom(on: boolean) {
    if (on) this.zoomedAt = 0;
    this.set({ autoZoom: on, zoom: zoomRange(this.stream) ?? this.state.zoom });
  }

  async changeZoom(z: number) {
    const set = await setZoom(this.stream, z);
    if (set === null) return null;
    log("zoom", { zoom: set });
    localStorage.setItem(ZOOM_KEY, String(set));
    this.zoomedAt = clockMs();
    this.set({ zoom: zoomRange(this.stream), zoomGen: this.state.zoomGen + 1 });
    return set;
  }

  /** During setup: zoom in until the whole board fills the picture (or out if it is cut off). */
  onSetupPoints = (pts: Point[] | null) => {
    this.set({ setupPoints: pts });
    const range = zoomRange(this.stream);
    if (!pts || !range || !this.state.autoZoom || this.restarting) return;
    // board positions from before the last zoom are out of date
    if (clockMs() - this.zoomedAt < 2000) return;
    const z = nextZoom(range.value, zoomToFit(pts, this.video.videoWidth, this.video.videoHeight), range.min, range.max);
    if (z === null) return;
    void this.changeZoom(z).then((set) => {
      if (set !== null) this.flash(`Kamera zoomt an die Scheibe heran (${set.toFixed(1)}×).`);
    });
  };

  zoomNow() {
    return zoomRange(this.stream);
  }

  get mediaStream() {
    return this.stream;
  }

  // ------------------------------------------------------------------ frozen camera

  private startWatch() {
    this.watch?.stop();
    this.watch = this.stream ? new CameraWatch(this.video, this.stream) : null;
    if (this.watchTimer === null) this.watchTimer = window.setInterval(() => void this.checkCamera(), WATCH_MS);
  }

  /** Start the camera again (same zoom); the station keeps its board position and visits. */
  async restartCamera(reason: string) {
    const video = this.video;
    if (this.restarting) return;
    this.restarting = true;
    const run = this.run;
    console.warn("Kamera neu starten:", reason);
    log("camera-restart", { reason });
    try {
      this.lastClock = Math.max(this.lastClock, this.clockBase + video.currentTime * 1000);
      this.watch?.stop();
      stopCamera(this.stream);
      const stream = await startCamera(video, undefined, storedZoom());
      if (run !== this.run) {
        stopCamera(stream);
        return;
      }
      this.stream = stream;
      // the video clock starts again at 0: keep the station's times going forward
      this.clockBase = this.lastClock + TICK_MS;
      this.startWatch();
      this.warmup = WARMUP_TICKS;
      this.set({ cameraInfo: { restarts: (this.state.cameraInfo?.restarts ?? 0) + 1, reason } });
      sendLog();
      this.flash("Kamerabild hing – Kamera neu gestartet.");
    } catch (e) {
      console.error(e);
      this.flash("Kamera hängt. Bitte im Menü „Kamera neu starten“ tippen.");
    } finally {
      this.restarting = false;
    }
  }

  private async checkCamera() {
    if (document.visibilityState !== "visible" || this.restarting || !this.watch) return;
    const reason = this.watch.stale();
    if (!reason) {
      this.speechWait = 0;
      return;
    }
    // iOS mutes the camera while the caller speaks: wait for the end of the sentence (at most 6 s)
    if (typeof speechSynthesis !== "undefined" && speechSynthesis.speaking && ++this.speechWait * WATCH_MS < 6000) return;
    this.speechWait = 0;
    // several restarts one after another: something else is wrong, do not keep the station from working
    const now = clockMs();
    this.restarts = this.restarts.filter((t) => now - t < 60000);
    if (this.restarts.length >= 3 && now - this.restarts[this.restarts.length - 1] < RESTART_BACKOFF_MS) return;
    this.restarts.push(now);
    await this.restartCamera(reason);
  }

  /** Time of the current video picture for the tracker, never going backwards. */
  private frameClock() {
    let t = this.clockBase + this.video.currentTime * 1000;
    if (t < this.lastClock) {
      this.clockBase += this.lastClock - t;
      t = this.lastClock;
    }
    this.lastClock = t;
    return t;
  }

  grabStill = () => this.fullGrab.grab(this.video);

  acceptCalibration = (pts: Point[], frame: RGBAImage) => {
    log("calibration-accepted", { points: pts, width: frame.width, height: frame.height, zoom: zoomRange(this.stream)?.value ?? null });
    saveCalibration({ points: pts, width: frame.width, height: frame.height });
    this.beginLive(calibrate(pts, frame.width, frame.height));
  };

  openManual = (frame: RGBAImage, pts: Point[] | null) => {
    this.stopLoop();
    this.set({ calFrame: frame, manualStart: pts, phase: "calibrate" });
  };

  retakeManual() {
    this.set({ calFrame: this.grabStill() });
  }

  // ------------------------------------------------------------------ live loop

  private stopLoop() {
    if (this.timer) window.clearInterval(this.timer);
    this.timer = null;
  }

  private view = (v: Visit, done: boolean): VisitView => ({
    id: this.generation * GENERATION + v.id,
    darts: v.darts.map((d) => ({ ...d })),
    phase: v.phase,
    total: visitTotal(v),
    done,
    corrected: v.darts.some((d) => d.corrected),
  });

  private refresh() {
    const p = this.pipeline;
    if (!p) return;
    this.set({ current: this.view(p.tracker.visit, false), done: [...this.carried, ...p.tracker.history.map((v) => this.view(v, true))] });
  }

  /** Keep what the pipeline saw before it is replaced. */
  private carry() {
    if (this.pipeline) this.carried = [...this.carried, ...this.pipeline.tracker.history.map((v) => this.view(v, true))];
  }

  private beginLive(c: Calibration) {
    log("begin-live", { points: c.points, width: c.imageWidth, height: c.imageHeight });
    this.carry();
    const mine = ++this.generation;
    const p = new StationPipeline(c, { ignoreShadows: loadOptions().ignoreShadows });
    p.tipModel = this.tipModel;
    this.pipeline = p;
    this.visitFrame.clear();
    this.savedVisits.clear();
    const first = this.fullGrab.grab(this.video);
    p.resetEmpty(first);
    sendLog();
    sendReport("camera", { why: "Start", points: c.points, zoom: zoomRange(this.stream)?.value ?? null }, first, 1280);
    this.set({ cal: c, phase: "live", status: READY, setupPoints: null, calFrame: null, search: null, ready: true });
    window.setTimeout(() => this.generation === mine && this.set({ ready: false }), GLOW_MS);
    this.refresh();
    this.stopLoop();
    this.timer = window.setInterval(() => void this.tick(), TICK_MS);
  }

  /** The camera moved: find the board again by itself. True if the station restarted with the new position. */
  private relocate(full: RGBAImage): boolean {
    // at most every 10 still pictures
    const n = this.pipeline?.settleCount ?? 0;
    if (this.lastRelocate >= 0 && n - this.lastRelocate < 10) return false;
    this.lastRelocate = n;
    const found = autoCalibrate(full);
    const p = this.pipeline;
    if (!found || found.quality < GOOD_QUALITY || !p) return false;
    // keep the numbers as the player set them up (the colours repeat every 36°)
    const points = closestTurn(found.points, p.boardToImage);
    const now = p.currentPoints();
    const moved = Math.max(...points.map((q, i) => Math.hypot(q.x - now[i].x, q.y - now[i].y))) > 0.01 * full.width;
    log("relocate", { quality: found.quality, moved, points });
    if (!moved) return false;
    saveCalibration({ points, width: full.width, height: full.height });
    this.lastRelocate = -1;
    this.beginLive(calibrate(points, full.width, full.height));
    this.flash("Kamera hat sich bewegt – Scheibe automatisch neu gefunden.");
    return true;
  }

  /**
   * Keep the camera running: iOS sometimes pauses the video (an overlay, a
   * spoken announcement, the phone taken in hand). A frozen or ended camera
   * is restarted by the camera watch.
   */
  private keepCameraAlive(): boolean {
    const video = this.video;
    if (this.restarting) return false;
    if (video.paused) {
      video.play().catch(() => {});
      return false;
    }
    return video.readyState >= 2 && video.videoWidth > 0;
  }

  private async tick() {
    const p = this.pipeline;
    const video = this.video;
    if (!p) return;
    // a still picture that hangs (should not happen) must not stop the station for good
    if (this.busy) {
      if (++this.busyTicks * TICK_MS > 10000) this.busy = false;
      return;
    }
    if (!this.keepCameraAlive()) return;
    if (video.videoWidth !== p.cal.imageWidth || video.videoHeight !== p.cal.imageHeight) {
      // The picture turned (phone taken in hand without rotation lock). If it
      // stays like that, find the board again in the new picture.
      this.sizeChangedTicks++;
      this.set({ status: "Kamerabild hat sich gedreht – Handy wieder in die Halterung stellen." });
      if (this.sizeChangedTicks * TICK_MS > 2500) {
        this.sizeChangedTicks = 0;
        this.lastRelocate = -1;
        log("size-changed", { video: [video.videoWidth, video.videoHeight], cal: [p.cal.imageWidth, p.cal.imageHeight] });
        const full = this.fullGrab.grab(video);
        const found = autoCalibrate(full);
        if (found && found.quality >= GOOD_QUALITY) {
          saveCalibration({ points: found.points, width: full.width, height: full.height });
          this.beginLive(calibrate(found.points, full.width, full.height));
          this.flash("Bild hat sich gedreht – Scheibe automatisch neu gefunden.");
        }
      }
      return;
    }
    if (this.sizeChangedTicks > 0) {
      this.sizeChangedTicks = 0;
      this.set({ status: READY });
    }
    this.busy = true;
    this.busyTicks = 0;
    try {
      const h = Math.round((SMALL_WIDTH * video.videoHeight) / video.videoWidth);
      const small = this.smallGrab.grab(video, SMALL_WIDTH, h);
      if (this.warmup > 0) {
        // right after a restart: let light and focus settle, then look at the board again
        if (--this.warmup === 0) p.motion.markDirty();
        return;
      }
      const now = this.frameClock();
      // for Claude: a camera picture about once a minute, and the log
      if (++this.pictureTicks * TICK_MS >= 60000) {
        this.pictureTicks = 0;
        sendLog();
        sendReport("camera", { why: "regelmäßig", diag: { settles: p.settleCount, realigns: p.realignCount } }, this.fullGrab.grab(video), 1280);
      }
      const st = p.tick(small, now);
      if (st.moving && !this.state.moving) this.movedAt = performance.now();
      if (this.pictureTicks % 25 === 0) log("motion", { moving: st.moving, changed: st.changedPixels, noise: +st.noise.toFixed(2), light: Math.round(st.brightness), settles: p.settleCount });
      this.showMotion(st.moving, p.settleCount, Math.round(st.noise * 10) / 10, Math.round(st.brightness));
      if (st.settled) {
        const full = this.fullGrab.grab(video);
        const from = performance.now();
        const { events, frame } = await p.settleRefined(full, now);
        const ms = Math.round(performance.now() - from);
        // the station was stopped or set up again meanwhile
        if (p !== this.pipeline) return;
        const a = p.lastAlign;
        log("still", {
          i: frame.index,
          ms,
          // from the first movement to the score on the screen
          ...(events.some((e) => e.type === "dart") ? { sinceMove: Math.round(performance.now() - this.movedAt) } : {}),
          align: a && { ok: a.ok, shift: +a.shift.toFixed(2), inliers: +a.inliers.toFixed(3) },
          snap: p.lastSnap && { ok: p.lastSnap.ok, shift: +p.lastSnap.shift.toFixed(2), rest: +p.lastSnap.rest.toFixed(2) },
          recovery: p.lastRecovery,
          realigns: p.realignCount,
          phase: p.tracker.visit.phase,
          events: events.map((e) => (e.type === "dart" ? `dart ${e.dart.score.label}` : e.type)),
        });
        this.handleEvents(events, frame.index);
        if (events.some((e) => e.type === "camera-moved") && this.relocate(full)) return;
      } else if (st.moving && p.waiting && now - this.lastPeek > PEEK_MS) {
        // darts are being pulled: the point behind may be visible only for a moment
        this.lastPeek = now;
        const events = await p.peek(this.fullGrab.grab(video));
        if (p !== this.pipeline) return;
        if (events.length) {
          log("peek", { events: events.map((e) => (e.type === "dart-updated" ? `${e.before.label} → ${e.dart.score.label}` : e.type)) });
          this.handleEvents(events, -1);
        }
      }
    } catch (e) {
      console.error(e);
    } finally {
      this.busy = false;
    }
  }

  /** Twelve times a second: only tell the screens when something they show has changed. */
  private showMotion(moving: boolean, settles: number, noise: number, brightness: number) {
    const d = this.state.diag;
    const same = d.settles === settles && Math.abs(d.noise - noise) < 0.3 && Math.abs(d.brightness - brightness) < 3;
    this.set({ moving, ...(same ? {} : { diag: { ...d, settles, noise, brightness } }) });
  }

  private handleEvents(events: TrackerEvent[], frameIndex: number) {
    const p = this.pipeline!;
    for (const e of events) {
      switch (e.type) {
        case "dart":
          this.set({ diag: { ...this.state.diag, darts: this.state.diag.darts + 1 } });
          if (e.dart.source === "auto") this.visitFrame.set(e.visit.id, frameIndex);
          if (e.dart.source === "late") this.flash(`Verdeckter Dart nachgetragen: ${e.dart.score.label}`);
          this.set({ status: e.visit.darts.length >= 3 ? "Darts ziehen" : READY });
          break;
        case "visit-complete":
          this.set({ status: "Darts ziehen" });
          break;
        case "pulling":
          this.set({ status: e.missing > 0 ? `${e.missing === 1 ? "1 Dart fehlt" : `${e.missing} Darts fehlen`} – Darts einzeln ziehen` : "Darts werden gezogen …" });
          break;
        case "dart-updated":
          this.flash(e.uncovered ? `Dart ${e.visit.darts.indexOf(e.dart) + 1} jetzt gesehen: ${e.dart.score.label}` : `Dart nachgebessert: ${e.before.label} → ${e.dart.score.label}`);
          if (e.uncovered) this.set({ status: "Danke, alle Darts ziehen" });
          break;
        case "visit-done":
          this.onVisitDone(e.visit);
          this.set({ status: READY });
          break;
        case "camera-realigned": {
          const full = p.lastSettled?.full;
          if (full) saveCalibration({ points: p.currentPoints(), width: full.width, height: full.height });
          // touching the phone gives a dozen of these in a row: one picture every 10 s is enough
          if (clockMs() - this.lastRealignPicture > 10000) {
            this.lastRealignPicture = clockMs();
            sendReport("camera", { why: "neu ausgerichtet", recovery: p.lastRecovery, points: p.currentPoints() }, full, 1280);
          }
          this.flash("Handy hat sich bewegt – Bild automatisch neu ausgerichtet.");
          break;
        }
        case "camera-moved":
          this.set({ status: "Kamera verschoben? Im Menü „Scheibe neu suchen“ antippen." });
          break;
        case "dart-retracted":
          this.set({ diag: { ...this.state.diag, darts: Math.max(0, this.state.diag.darts - 1) }, status: READY });
          break;
        case "occluded":
        case "dart-removed":
          break;
      }
    }
    if (!events.length) return;
    const now = p.tracker.visit;
    const hint = pullHint(now);
    if (hint) {
      this.set({ status: hint.shown });
      if (this.hinted !== now) {
        this.hinted = now;
        say([{ text: hint.spoken }]);
      }
    }
    this.refresh();
    for (const cb of this.listeners) cb(events, (v) => this.view(v, p.tracker.visit !== v));
  }

  private onVisitDone(v: Visit) {
    const corrected = v.darts.some((d) => d.corrected);
    const s = loadStats();
    s.visits++;
    if (corrected) s.visitsCorrected++;
    s.darts += v.darts.length;
    s.dartsCorrected += v.darts.filter((d) => d.corrected).length;
    this.setStats(s);
    void this.storeTraining(v);
    const p = this.pipeline;
    const frame = p?.recent.get(this.visitFrame.get(v.id) ?? -1) ?? p?.lastSettled;
    sendLog();
    sendReport(
      "visit",
      { id: v.id, darts: v.darts.map((d) => ({ score: d.score.label, tip: d.tip, source: d.source, corrected: d.corrected, uncertain: d.uncertain ?? false })), frame: frame?.index ?? null },
      frame?.canonical,
    );
    for (const d of v.darts) {
      const crop = p?.dartCrops.get(d.id);
      if (p && crop) sendDart(v.id, d, crop, p.view);
    }
  }

  setStats(s: Stats) {
    saveStats(s);
    this.set({ stats: s });
  }

  recountSamples() {
    void countSamples().then((samples) => this.set({ samples }));
  }

  /** Save the image with all of the visit's darts plus the final positions. */
  private async storeTraining(v: Visit) {
    const p = this.pipeline;
    if (!p || !loadOptions().saveTraining) return;
    const id = this.savedVisits.get(v.id) ?? `${this.sessionId}-${this.generation}-${v.id}`;
    this.savedVisits.set(v.id, id);
    const ok = await saveVisitSample(p, v, this.visitFrame.get(v.id), id, this.sessionId);
    if (ok) this.set({ samples: await countSamples() });
  }

  // ------------------------------------------------------------------ corrections

  private findVisit(id: number): { visit: Visit; done: boolean } | null {
    const t = this.pipeline?.tracker;
    const own = id - this.generation * GENERATION;
    if (!t || own < 1) return null;
    if (t.visit.id === own) return { visit: t.visit, done: false };
    const v = t.history.find((x) => x.id === own);
    return v ? { visit: v, done: true } : null;
  }

  /** A dart of an already counted visit was changed. */
  private countLateCorrection(wasCorrected: boolean) {
    const s = loadStats();
    if (!wasCorrected) s.visitsCorrected++;
    s.dartsCorrected++;
    this.setStats(s);
  }

  /** Can this visit still be corrected here? (Not after the board was set up again.) */
  knows(visitId: number): boolean {
    return this.findVisit(visitId) !== null;
  }

  /** What the correction dialog shows for a dart (null: add one). */
  correcting(visitId: number, dart: TrackedDart | null): Correcting | null {
    const p = this.pipeline;
    const found = this.findVisit(visitId);
    if (!p || !found) return null;
    const live = dart ? (found.visit.darts.find((d) => d.id === dart.id) ?? dart) : null;
    let image = (live && p.recent.get(live.frame)?.canonical) || p.lastSettled?.canonical || null;
    if (!image) {
      // no still picture yet: take the current camera picture, so a dart can always be placed in the picture
      const video = this.video;
      try {
        if (video.videoWidth === p.cal.imageWidth && video.videoHeight === p.cal.imageHeight) image = p.warp(this.fullGrab.grab(video));
      } catch {
        image = null;
      }
    }
    return { visitId, dart: live, image, view: p.view, others: found.visit.darts.filter((d) => d.tip && d.id !== live?.id).map((d) => d.tip!) };
  }

  applyCorrection(c: Correcting, tip: Point | null, score: Score) {
    const t = this.pipeline?.tracker;
    const found = this.findVisit(c.visitId);
    if (!t || !found) return;
    const wasCorrected = found.visit.darts.some((d) => d.corrected);
    const data = { visit: found.visit.id, from: c.dart?.score.label ?? null, to: score.label, tip, oldTip: c.dart?.tip ?? null };
    log("correction", data);
    sendLog();
    sendReport("correction", data, c.image);
    if (c.dart) t.correctDart(c.dart.id, tip, score);
    else t.addManualDart(tip, score);
    if (found.done) {
      // a finished visit: update the statistics and the stored training image
      this.countLateCorrection(wasCorrected);
      void this.storeTraining(found.visit);
    }
    this.refresh();
  }

  /** One tap on a field offered for an unsure dart. */
  pickField(visitId: number, dart: TrackedDart, field: NearField) {
    const p = this.pipeline;
    const found = this.findVisit(visitId);
    if (!p || !found) return;
    const wasCorrected = found.visit.darts.some((d) => d.corrected);
    const changed = field.score.label !== dart.score.label;
    log("picked", { visit: found.visit.id, dart: dart.id, from: dart.score.label, to: field.score.label });
    const live = p.tracker.pickField(dart.id, field);
    if (found.done && live) {
      // the visit was sent before the answer: send the dart again with it
      const crop = p.dartCrops.get(dart.id);
      if (crop) sendDart(found.visit.id, live, crop, p.view);
      if (changed) this.countLateCorrection(wasCorrected);
      void this.storeTraining(found.visit);
    }
    this.refresh();
  }

  deleteDart(c: Correcting) {
    const t = this.pipeline?.tracker;
    const found = this.findVisit(c.visitId);
    if (!t || !c.dart || !found) return;
    if (!found.done) t.removeDart(c.dart.id);
    else t.correctDart(c.dart.id, null, { segment: 0, multiplier: 0, points: 0, label: "0" });
    this.refresh();
  }

  /**
   * A dart the camera had counted was typed over in the game (its place among
   * the darts seen): the detection was wrong there, only the field is known.
   */
  typedOver(visitId: number, place: number, from: string, score: Score) {
    const found = this.findVisit(visitId);
    const p = this.pipeline;
    if (!found || !p || from === score.label) return;
    const wasCorrected = found.visit.darts.some((d) => d.corrected);
    const dart = found.visit.darts.filter((d) => d.source !== "missing")[place];
    const data = { visit: found.visit.id, dart: dart?.id ?? null, from, to: score.label, by: "keypad" };
    log("correction", data);
    sendLog();
    sendReport("correction", data);
    if (dart) p.tracker.correctDart(dart.id, null, score);
    if (found.done) this.countLateCorrection(wasCorrected);
    this.refresh();
  }

  /** "Weiter": the darts are out, the next visit starts. */
  nextVisit() {
    const p = this.pipeline;
    if (!p) return;
    const full = this.fullGrab.grab(this.video);
    this.handleEvents(p.tracker.forceNextVisit(p.warp(full)), -1);
    this.set({ status: READY });
  }
}

let one: Detector | null = null;

/** The phone's detector (made on first use, browser only). */
export function detector(): Detector {
  return (one ??= new Detector());
}

const never = () => () => {};

/** What the detector sees, kept up to date. With `on` false nothing is started or watched. */
export function useDetector(on = true): DetectorState {
  return useSyncExternalStore(
    on ? (cb) => detector().subscribe(cb) : never,
    () => (on ? detector().snapshot() : START),
    () => START,
  );
}
