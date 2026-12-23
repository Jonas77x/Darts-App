"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { NearField, Point, Score } from "@/vision/board";
import { boardToCanonical, calibrate, validateCalibration, type Calibration, type CanonicalView } from "@/vision/calibration";
import { applyH, mul3, type Mat3 } from "@/vision/homography";
import type { RGBAImage } from "@/vision/image";
import { closestTurn, StationPipeline } from "@/vision/pipeline";
import { fieldChoices, visitTotal, waitsForPull, type TrackedDart, type TrackerEvent, type Visit } from "@/vision/tracker";
import { CameraWatch, clockMs, FrameGrabber, keepAwake, largestPicture, setZoom, startCamera, stopCamera, zoomRange, type ZoomRange } from "@/lib/camera";
import { drawBoardWires, drawMarker } from "@/lib/overlay";
import { loadCalibration, loadOptions, loadStats, saveCalibration, saveOptions, saveStats, type Options, type Stats } from "@/lib/settings";
import { countSamples, exportZip, clearSamples } from "@/lib/trainingStore";
import { saveVisitSample } from "@/lib/trainingCapture";
import { loadTipModel } from "@/lib/tipModelBrowser";
import { recordTestVideo, saveBlob, type TestRecording } from "@/lib/recorder";
import type { RunModel } from "@/vision/tipModel";
import Calibrator from "./Calibrator";
import AutoSetup from "./AutoSetup";
import { autoCalibrate, GOOD_QUALITY } from "@/vision/autocalib";
import CorrectionDialog from "./CorrectionDialog";
import { practice501, type PracticeState } from "@/game/practice";
import { callPhrase, type Phrase } from "@/game/caller";
import { checkoutLabel } from "@/game/checkout";
import { callerLang, loadCaller, saveCaller, say, useCallerPrefs } from "@/lib/caller";
import { nextZoom, zoomToFit } from "@/vision/zoom";
import { log } from "@/lib/stationLog";
import { configureUpload, sendDart, sendLog, sendReport } from "@/lib/stationUpload";
import { FieldChoice } from "./FieldChoice";
import { buildReport } from "@/lib/report";
import type { Dart } from "@/game/x01";

type Phase = "intro" | "starting" | "auto" | "calibrate" | "live" | "error";

/** Everything the correction dialog needs, captured when it opens. */
type Correcting = { visitId: number; dart: TrackedDart | null; image: RGBAImage | null; view: CanonicalView; others: Point[] };

type VisitView = { id: number; darts: TrackedDart[]; phase: Visit["phase"]; total: number; done: boolean; corrected: boolean };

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

function storedZoom(): number {
  const z = Number(typeof localStorage === "undefined" ? NaN : localStorage.getItem(ZOOM_KEY));
  return Number.isFinite(z) && z > 0 ? z : 1;
}

const visitDarts = (v: Visit): Dart[] => v.darts.map((d) => d.score);
const openDarts = (v: Visit): Dart[] => v.darts.filter((d) => d.source !== "missing").map((d) => d.score);

/** The 501 state with the given visit as the last (open) one. */
function visitState(p: StationPipeline, v: Visit, carried: Dart[][], from: number): PracticeState {
  const all = [...carried, ...p.tracker.history.map(visitDarts)];
  const k = p.tracker.history.indexOf(v);
  const before = k >= 0 ? all.slice(0, carried.length + k) : all;
  return practice501(before.slice(from), openDarts(v));
}

/** What to do about a point hidden behind another dart, or null if there is none. */
function pullHint(v: Visit): { shown: string; spoken: string } | null {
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

function snapshotVisit(v: Visit, done: boolean): VisitView {
  return {
    id: v.id,
    darts: v.darts.map((d) => ({ ...d })),
    phase: v.phase,
    total: visitTotal(v),
    done,
    corrected: v.darts.some((d) => d.corrected),
  };
}

export default function Station() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const debugRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const pipelineRef = useRef<StationPipeline | null>(null);
  const smallGrab = useRef<FrameGrabber | null>(null);
  const fullGrab = useRef<FrameGrabber | null>(null);
  const busy = useRef(false);
  /** Ticks a still picture has been running (watchdog). */
  const busyTicks = useRef(0);
  const restarting = useRef(false);
  const watch = useRef<CameraWatch | null>(null);
  const watchTimer = useRef<number | null>(null);
  /** Watch checks a restart has been waiting for the caller to finish speaking. */
  const speechWait = useRef(0);
  /** Ticks left after a camera restart before still pictures count again. */
  const warmup = useRef(0);
  /** Times of recent camera restarts (to slow down when they come one after another). */
  const restarts = useRef<number[]>([]);
  /** Times for the tracker: the video clock starts at 0 again after a camera restart. */
  const clockBase = useRef(0);
  const lastClock = useRef(0);
  /** When the zoom was last changed by itself during setup (old board positions are ignored for a moment). */
  const zoomedAt = useRef(0);
  const autoZoom = useRef(true);
  /** Ticks since the last camera picture sent to Claude. */
  const pictureTicks = useRef(0);
  const [autoZoomOn, setAutoZoomOn] = useState(true);
  const setAuto = (on: boolean) => {
    autoZoom.current = on;
    setAutoZoomOn(on);
  };
  /** Ticks for which the camera picture has had another size (phone turned). */
  const sizeChangedTicks = useRef(0);
  const tipModel = useRef<RunModel | null>(null);
  const timer = useRef<number | null>(null);
  const wake = useRef<{ release: () => void } | null>(null);
  const sessionId = useRef("");
  /** Visit id -> frame index whose image holds all its darts (for training data). */
  const lastRealignPicture = useRef(-1e9);
  /** When the station last looked for a hidden point while something moved. */
  const lastPeek = useRef(-1e9);
  const visitFrame = useRef(new Map<number, number>());
  const savedVisits = useRef(new Map<number, string>());

  const [phase, setPhase] = useState<Phase>("intro");
  const [error, setError] = useState<string | null>(null);
  const [calFrame, setCalFrame] = useState<RGBAImage | null>(null);
  const [manualStart, setManualStart] = useState<Point[] | null>(null);
  const [cal, setCal] = useState<Calibration | null>(null);
  const [current, setCurrent] = useState<VisitView | null>(null);
  const [history, setHistory] = useState<VisitView[]>([]);
  const [status, setStatus] = useState("Bereit – wirf!");
  const [notice, setNotice] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const [diag, setDiag] = useState({ settles: 0, noise: 0, brightness: 0, darts: 0 });
  const [stats, setStats] = useState<Stats>({ visits: 0, visitsCorrected: 0, darts: 0, dartsCorrected: 0 });
  const [options, setOptions] = useState<Options>({ ignoreShadows: true, saveTraining: true, showDebug: false, shareWithClaude: true });
  const [samples, setSamples] = useState(0);
  const [modelState, setModelState] = useState<"loading" | "ready" | "none">("loading");
  const [showPreview, setShowPreview] = useState(true);
  const [menu, setMenu] = useState(false);
  const [zoom, setZoomState] = useState<ZoomRange | null>(null);
  const [zoomSupported, setZoomSupported] = useState<boolean | null>(null);
  /** Bumped when the zoom changes: the setup then looks for the board afresh. */
  const [zoomGen, setZoomGen] = useState(0);
  const [report, setReport] = useState<File | "building" | null>(null);
  const [cameraInfo, setCameraInfo] = useState<{ restarts: number; reason: string } | null>(null);
  const callerPrefs = useCallerPrefs();
  const [recording, setRecording] = useState(false);
  const recorder = useRef<TestRecording | null>(null);
  const lastRelocate = useRef(-1);
  const [correcting, setCorrecting] = useState<Correcting | null>(null);
  /** Points of the board found during setup, for the live picture. */
  const [setupPoints, setSetupPoints] = useState<Point[] | null>(null);
  /** Solo 501 leg (double out) played with the detected darts. */
  const [practice, setPractice] = useState<PracticeState | null>(null);
  /** Visits of earlier pipelines (the station restarts when the camera moved). */
  const carried = useRef<Dart[][]>([]);
  /** Visits before this index do not belong to the 501 game (after "Neues Leg"). */
  const practiceFrom = useRef(0);
  /** Visits whose score the caller has already announced. */
  const called = useRef(new Set<number>());
  /** Visits for which the station has said which dart to pull first. */
  const hinted = useRef(new Set<number>());

  useEffect(() => {
    sessionId.current = `s${Date.now().toString(36)}`;
    configureUpload(loadOptions().shareWithClaude, sessionId.current);
    // Settings live in localStorage, which only exists in the browser.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStats(loadStats());
    setOptions(loadOptions());
    countSamples().then(setSamples).catch(() => {});
    loadTipModel().then((m) => {
      tipModel.current = m;
      if (pipelineRef.current) pipelineRef.current.tipModel = m;
      setModelState(m ? "ready" : "none");
    });
    return () => {
      if (timer.current) window.clearInterval(timer.current);
      if (watchTimer.current) window.clearInterval(watchTimer.current);
      watch.current?.stop();
      stopCamera(streamRef.current);
      wake.current?.release();
    };
  }, []);

  const flash = useCallback((msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice((n) => (n === msg ? null : n)), 4000);
  }, []);

  // ------------------------------------------------------------------ camera

  const start = async () => {
    // iOS only lets a page speak after a tap: say nothing now, so the caller works later.
    say([{ text: " " }]);
    setPhase("starting");
    setError(null);
    try {
      const video = videoRef.current!;
      streamRef.current = await startCamera(video, undefined, storedZoom());
      const range = zoomRange(streamRef.current);
      setZoomState(range);
      setZoomSupported(range !== null);
      log("camera-start", { video: [video.videoWidth, video.videoHeight], zoom: range, largest: largestPicture(streamRef.current) });
      startWatch(video);
      smallGrab.current = new FrameGrabber();
      fullGrab.current = new FrameGrabber();
      wake.current = await keepAwake();
      const stored = loadCalibration();
      if (stored && stored.width === video.videoWidth && stored.height === video.videoHeight) {
        const c = calibrate(stored.points, stored.width, stored.height);
        if (!validateCalibration(c)) {
          // Still the same place? Look for the board once; if it moved, set up again.
          await new Promise((r) => setTimeout(r, 400));
          const frame = fullGrab.current!.grab(video);
          const found = autoCalibrate(frame);
          const turned = found ? closestTurn(found.points, c.boardToImage) : null;
          const moved =
            found && turned && found.quality >= GOOD_QUALITY && Math.max(...turned.map((p, i) => Math.hypot(p.x - stored.points[i].x, p.y - stored.points[i].y))) > 0.02 * stored.width;
          log("start-check", { stored: stored.points, found: turned, quality: found?.quality ?? null, moved });
          // only go on with the stored position if the board is really still there
          if (found && found.quality >= GOOD_QUALITY && !moved) {
            beginLive(c);
            return;
          }
        }
      }
      openAutoSetup();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase("error");
    }
  };

  const openAutoSetup = () => {
    stopLoop();
    setAuto(true);
    // start wide, so a board that is partly out of the picture is found too; the zoom then follows the board
    const range = zoomRange(streamRef.current);
    if (range && range.value > range.min) void changeZoom(range.min);
    setPhase("auto");
  };

  // ------------------------------------------------------------------ zoom

  const changeZoom = async (z: number) => {
    const set = await setZoom(streamRef.current, z);
    if (set === null) return null;
    log("zoom", { zoom: set });
    localStorage.setItem(ZOOM_KEY, String(set));
    zoomedAt.current = clockMs();
    setZoomState(zoomRange(streamRef.current));
    setZoomGen((g) => g + 1);
    return set;
  };

  /** During setup: zoom in until the whole board fills the picture (or out if it is cut off). */
  const onSetupPoints = useCallback((pts: Point[] | null) => {
    setSetupPoints(pts);
    const video = videoRef.current;
    const range = zoomRange(streamRef.current);
    if (!pts || !video || !range || !autoZoom.current || restarting.current) return;
    // board positions from before the last zoom are out of date
    if (clockMs() - zoomedAt.current < 2000) return;
    const z = nextZoom(range.value, zoomToFit(pts, video.videoWidth, video.videoHeight), range.min, range.max);
    if (z === null) return;
    void changeZoom(z).then((set) => {
      if (set !== null) flash(`Kamera zoomt an die Scheibe heran (${set.toFixed(1)}×).`);
    });
  }, [flash]);

  // ------------------------------------------------------------------ frozen camera

  const startWatch = (video: HTMLVideoElement) => {
    watch.current?.stop();
    watch.current = streamRef.current ? new CameraWatch(video, streamRef.current) : null;
    if (watchTimer.current === null) watchTimer.current = window.setInterval(() => void checkCamera(), WATCH_MS);
  };

  /** Start the camera again (same zoom); the station keeps its board position and visits. */
  const restartCamera = async (reason: string) => {
    const video = videoRef.current;
    if (!video || restarting.current) return;
    restarting.current = true;
    console.warn("Kamera neu starten:", reason);
    log("camera-restart", { reason });
    try {
      lastClock.current = Math.max(lastClock.current, clockBase.current + video.currentTime * 1000);
      watch.current?.stop();
      stopCamera(streamRef.current);
      streamRef.current = await startCamera(video, undefined, storedZoom());
      // the video clock starts again at 0: keep the station's times going forward
      clockBase.current = lastClock.current + TICK_MS;
      startWatch(video);
      warmup.current = WARMUP_TICKS;
      setCameraInfo((c) => ({ restarts: (c?.restarts ?? 0) + 1, reason }));
      sendLog();
      flash("Kamerabild hing – Kamera neu gestartet.");
    } catch (e) {
      console.error(e);
      flash("Kamera hängt. Bitte im Menü „Kamera neu starten“ tippen.");
    } finally {
      restarting.current = false;
    }
  };

  const checkCamera = async () => {
    if (document.visibilityState !== "visible" || restarting.current || !watch.current) return;
    const reason = watch.current.stale();
    if (!reason) {
      speechWait.current = 0;
      return;
    }
    // iOS mutes the camera while the caller speaks: wait for the end of the sentence (at most 6 s)
    if (typeof speechSynthesis !== "undefined" && speechSynthesis.speaking && ++speechWait.current * WATCH_MS < 6000) return;
    speechWait.current = 0;
    // several restarts one after another: something else is wrong, do not keep the station from working
    const now = clockMs();
    restarts.current = restarts.current.filter((t) => now - t < 60000);
    if (restarts.current.length >= 3 && now - restarts.current[restarts.current.length - 1] < RESTART_BACKOFF_MS) return;
    restarts.current.push(now);
    await restartCamera(reason);
  };

  /** Time of the current video picture for the tracker, never going backwards. */
  const frameClock = (video: HTMLVideoElement) => {
    let t = clockBase.current + video.currentTime * 1000;
    if (t < lastClock.current) {
      clockBase.current += lastClock.current - t;
      t = lastClock.current;
    }
    lastClock.current = t;
    return t;
  };

  const grabStill = useCallback(() => fullGrab.current!.grab(videoRef.current!), []);

  const acceptCalibration = (pts: Point[], frame: RGBAImage) => {
    log("calibration-accepted", { points: pts, width: frame.width, height: frame.height, zoom: zoomRange(streamRef.current)?.value ?? null });
    saveCalibration({ points: pts, width: frame.width, height: frame.height });
    beginLive(calibrate(pts, frame.width, frame.height));
  };

  const openManual = (frame: RGBAImage, pts: Point[] | null) => {
    stopLoop();
    setCalFrame(frame);
    setManualStart(pts);
    setPhase("calibrate");
  };

  // ------------------------------------------------------------------ live loop

  const stopLoop = () => {
    if (timer.current) window.clearInterval(timer.current);
    timer.current = null;
  };

  const refresh = useCallback(() => {
    const p = pipelineRef.current;
    if (!p) return;
    setCurrent(snapshotVisit(p.tracker.visit, false));
    setHistory(p.tracker.history.slice(-8).reverse().map((v) => snapshotVisit(v, true)));
    setPractice(practice501([...carried.current, ...p.tracker.history.map(visitDarts)].slice(practiceFrom.current), openDarts(p.tracker.visit)));
  }, []);

  const beginLive = (c: Calibration) => {
    log("begin-live", { points: c.points, width: c.imageWidth, height: c.imageHeight });
    const old = pipelineRef.current;
    if (old) carried.current.push(...old.tracker.history.map((v) => v.darts.map((d) => d.score)));
    setCal(c);
    const opts = loadOptions();
    const p = new StationPipeline(c, { ignoreShadows: opts.ignoreShadows });
    p.tipModel = tipModel.current;
    pipelineRef.current = p;
    visitFrame.current.clear();
    const video = videoRef.current!;
    const first = fullGrab.current!.grab(video);
    p.resetEmpty(first);
    sendLog();
    sendReport("camera", { why: "Start", points: c.points, zoom: zoomRange(streamRef.current)?.value ?? null }, first, 1280);
    setPhase("live");
    setStatus("Bereit – wirf!");
    refresh();
    stopLoop();
    timer.current = window.setInterval(tick, TICK_MS);
  };

  /** The camera moved: find the board again by itself. True if the station restarted with the new position. */
  const relocate = (full: RGBAImage): boolean => {
    // at most every 10 still pictures
    const n = pipelineRef.current?.settleCount ?? 0;
    if (lastRelocate.current >= 0 && n - lastRelocate.current < 10) return false;
    lastRelocate.current = n;
    const found = autoCalibrate(full);
    const p = pipelineRef.current;
    if (!found || found.quality < GOOD_QUALITY || !p) return false;
    // keep the numbers as the player set them up (the colours repeat every 36°)
    const points = closestTurn(found.points, p.boardToImage);
    const now = p.currentPoints();
    const moved = Math.max(...points.map((q, i) => Math.hypot(q.x - now[i].x, q.y - now[i].y))) > 0.01 * full.width;
    log("relocate", { quality: found.quality, moved, points });
    if (!moved) return false;
    saveCalibration({ points, width: full.width, height: full.height });
    lastRelocate.current = -1;
    beginLive(calibrate(points, full.width, full.height));
    flash("Kamera hat sich bewegt – Scheibe automatisch neu gefunden.");
    return true;
  };

  /**
   * Keep the camera running: iOS sometimes pauses the video (an overlay, a
   * spoken announcement, the phone taken in hand). A frozen or ended camera
   * is restarted by the camera watch.
   */
  const keepCameraAlive = (video: HTMLVideoElement): boolean => {
    if (restarting.current) return false;
    if (video.paused) {
      video.play().catch(() => {});
      return false;
    }
    return video.readyState >= 2 && video.videoWidth > 0;
  };

  const tick = async () => {
    const p = pipelineRef.current;
    const video = videoRef.current;
    if (!p || !video) return;
    // a still picture that hangs (should not happen) must not stop the station for good
    if (busy.current) {
      if (++busyTicks.current * TICK_MS > 10000) busy.current = false;
      return;
    }
    if (!keepCameraAlive(video)) return;
    if (video.videoWidth !== p.cal.imageWidth || video.videoHeight !== p.cal.imageHeight) {
      // The picture turned (phone taken in hand without rotation lock). If it
      // stays like that, find the board again in the new picture.
      sizeChangedTicks.current++;
      setStatus("Kamerabild hat sich gedreht – Handy wieder in die Halterung stellen.");
      if (sizeChangedTicks.current * TICK_MS > 2500) {
        sizeChangedTicks.current = 0;
        lastRelocate.current = -1;
        log("size-changed", { video: [video.videoWidth, video.videoHeight], cal: [p.cal.imageWidth, p.cal.imageHeight] });
        const full = fullGrab.current!.grab(video);
        const found = autoCalibrate(full);
        if (found && found.quality >= GOOD_QUALITY) {
          saveCalibration({ points: found.points, width: full.width, height: full.height });
          beginLive(calibrate(found.points, full.width, full.height));
          flash("Bild hat sich gedreht – Scheibe automatisch neu gefunden.");
        }
      }
      return;
    }
    if (sizeChangedTicks.current > 0) {
      sizeChangedTicks.current = 0;
      setStatus("Bereit – wirf!");
    }
    busy.current = true;
    busyTicks.current = 0;
    try {
      const h = Math.round((SMALL_WIDTH * video.videoHeight) / video.videoWidth);
      const small = smallGrab.current!.grab(video, SMALL_WIDTH, h);
      if (warmup.current > 0) {
        // right after a restart: let light and focus settle, then look at the board again
        if (--warmup.current === 0) p.motion.markDirty();
        return;
      }
      const now = frameClock(video);
      // for Claude: a camera picture about once a minute, and the log
      if (++pictureTicks.current * TICK_MS >= 60000) {
        pictureTicks.current = 0;
        sendLog();
        sendReport("camera", { why: "regelmäßig", diag: { settles: p.settleCount, realigns: p.realignCount } }, fullGrab.current!.grab(video), 1280);
      }
      const st = p.tick(small, now);
      if (pictureTicks.current % 25 === 0) log("motion", { moving: st.moving, changed: st.changedPixels, noise: +st.noise.toFixed(2), light: Math.round(st.brightness), settles: p.settleCount });
      setMoving(st.moving);
      setDiag((d) => ({ ...d, settles: p.settleCount, noise: Math.round(st.noise * 10) / 10, brightness: Math.round(st.brightness) }));
      if (st.settled) {
        const full = fullGrab.current!.grab(video);
        const { events, frame } = await p.settleRefined(full, now);
        const a = p.lastAlign;
        log("still", {
          i: frame.index,
          align: a && { ok: a.ok, shift: +a.shift.toFixed(2), inliers: +a.inliers.toFixed(3) },
          snap: p.lastSnap && { ok: p.lastSnap.ok, shift: +p.lastSnap.shift.toFixed(2), rest: +p.lastSnap.rest.toFixed(2) },
          recovery: p.lastRecovery,
          realigns: p.realignCount,
          phase: p.tracker.visit.phase,
          events: events.map((e) => (e.type === "dart" ? `dart ${e.dart.score.label}` : e.type)),
        });
        handleEvents(events, frame.index);
        if (events.some((e) => e.type === "camera-moved") && relocate(full)) return;
        if (debugRef.current && loadOptions().showDebug) drawDebug(debugRef.current, p);
      } else if (st.moving && p.waiting && now - lastPeek.current > PEEK_MS) {
        // darts are being pulled: the point behind may be visible only for a moment
        lastPeek.current = now;
        const events = await p.peek(fullGrab.current!.grab(video));
        if (events.length) {
          log("peek", { events: events.map((e) => (e.type === "dart-updated" ? `${e.before.label} → ${e.dart.score.label}` : e.type)) });
          handleEvents(events, -1);
        }
      }
    } catch (e) {
      console.error(e);
    } finally {
      busy.current = false;
    }
  };

  const handleEvents = (events: TrackerEvent[], frameIndex: number) => {
    const p = pipelineRef.current!;
    announce(p, events);
    for (const e of events) {
      switch (e.type) {
        case "dart":
          setDiag((d) => ({ ...d, darts: d.darts + 1 }));
          if (e.dart.source === "auto") visitFrame.current.set(e.visit.id, frameIndex);
          if (e.dart.source === "late") flash(`Verdeckter Dart nachgetragen: ${e.dart.score.label}`);
          setStatus(e.visit.darts.length >= 3 ? "Darts ziehen" : "Bereit – wirf!");
          break;
        case "visit-complete":
          setStatus("Darts ziehen");
          break;
        case "pulling":
          setStatus(e.missing > 0 ? `${e.missing === 1 ? "1 Dart fehlt" : `${e.missing} Darts fehlen`} – Darts einzeln ziehen` : "Darts werden gezogen …");
          break;
        case "dart-updated":
          flash(e.uncovered ? `Dart ${e.visit.darts.indexOf(e.dart) + 1} jetzt gesehen: ${e.dart.score.label}` : `Dart nachgebessert: ${e.before.label} → ${e.dart.score.label}`);
          if (e.uncovered) setStatus("Danke, alle Darts ziehen");
          break;
        case "visit-done":
          onVisitDone(e.visit);
          setStatus("Bereit – wirf!");
          break;
        case "camera-realigned": {
          const full = p.lastSettled?.full;
          if (full) saveCalibration({ points: p.currentPoints(), width: full.width, height: full.height });
          // touching the phone gives a dozen of these in a row: one picture every 10 s is enough
          if (clockMs() - lastRealignPicture.current > 10000) {
            lastRealignPicture.current = clockMs();
            sendReport("camera", { why: "neu ausgerichtet", recovery: p.lastRecovery, points: p.currentPoints() }, full, 1280);
          }
          flash("Handy hat sich bewegt – Bild automatisch neu ausgerichtet.");
          break;
        }
        case "camera-moved":
          setStatus("Kamera verschoben? Im Menü „Scheibe neu suchen“ antippen.");
          break;
        case "dart-retracted":
          setDiag((d) => ({ ...d, darts: Math.max(0, d.darts - 1) }));
          setStatus("Bereit – wirf!");
          break;
        case "occluded":
        case "dart-removed":
          break;
      }
    }
    const hint = pullHint(p.tracker.visit);
    if (hint) {
      setStatus(hint.shown);
      if (!hinted.current.has(p.tracker.visit.id)) {
        hinted.current.add(p.tracker.visit.id);
        say([{ text: hint.spoken }]);
      }
    }
    if (events.length) refresh();
  };

  /** Caller: the score after the third dart (a bust or a checkout right away), like on TV. */
  const announce = (p: StationPipeline, events: TrackerEvent[]) => {
    const doneEv = events.find((e) => e.type === "visit-done");
    const v = doneEv && doneEv.type === "visit-done" ? doneEv.visit : p.tracker.visit;
    if (called.current.has(v.id) || v.darts.length === 0) return;
    const st = visitState(p, v, carried.current, practiceFrom.current);
    const real = v.darts.filter((d) => d.source !== "missing").length;
    // a point is hidden: the score comes once it was seen
    if (!doneEv && v.darts.some(waitsForPull)) return;
    if (!doneEv && !st.won && !st.bust && real < 3) return;
    const de = callerLang() === "de";
    const phrases: Phrase[] = [];
    if (st.won) phrases.push({ text: de ? "Game Shot und das Leg!" : "Game shot, and the leg!", slow: true });
    else if (st.bust) phrases.push(callPhrase({ kind: "bust" }, de ? "de" : "en"));
    else {
      phrases.push(callPhrase({ kind: "score", points: visitTotal(v) }, de ? "de" : "en"));
      if (st.remaining <= 170 && checkoutLabel(st.remaining, 3, "double")) phrases.push({ text: de ? `Noch ${st.remaining}.` : `You require ${st.remaining}.` });
    }
    called.current.add(v.id);
    say(phrases);
  };

  const onVisitDone = (v: Visit) => {
    const corrected = v.darts.some((d) => d.corrected);
    const s = loadStats();
    s.visits++;
    if (corrected) s.visitsCorrected++;
    s.darts += v.darts.length;
    s.dartsCorrected += v.darts.filter((d) => d.corrected).length;
    saveStats(s);
    setStats(s);
    void storeTraining(v);
    const p = pipelineRef.current;
    const frame = p?.recent.get(visitFrame.current.get(v.id) ?? -1) ?? p?.lastSettled;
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
  };

  /** Save the image with all of the visit's darts plus the final positions. */
  const storeTraining = async (v: Visit) => {
    const p = pipelineRef.current;
    if (!p || !loadOptions().saveTraining) return;
    const id = savedVisits.current.get(v.id) ?? `${sessionId.current}-${v.id}`;
    savedVisits.current.set(v.id, id);
    const ok = await saveVisitSample(p, v, visitFrame.current.get(v.id), id, sessionId.current);
    if (ok) setSamples(await countSamples());
  };

  // ------------------------------------------------------------------ corrections

  const findVisit = (id: number): { visit: Visit; done: boolean } | null => {
    const t = pipelineRef.current?.tracker;
    if (!t) return null;
    if (t.visit.id === id) return { visit: t.visit, done: false };
    const v = t.history.find((x) => x.id === id);
    return v ? { visit: v, done: true } : null;
  };

  /** A dart of an already counted visit was changed. */
  const countLateCorrection = (wasCorrected: boolean) => {
    const s = loadStats();
    if (!wasCorrected) s.visitsCorrected++;
    s.dartsCorrected++;
    saveStats(s);
    setStats(s);
  };

  const applyCorrection = (tip: Point | null, score: Score) => {
    const t = pipelineRef.current?.tracker;
    if (!t || !correcting) return;
    const found = findVisit(correcting.visitId);
    if (!found) return;
    const wasCorrected = found.visit.darts.some((d) => d.corrected);
    log("correction", { visit: correcting.visitId, from: correcting.dart?.score.label ?? null, to: score.label, tip, oldTip: correcting.dart?.tip ?? null });
    sendLog();
    sendReport("correction", { visit: correcting.visitId, from: correcting.dart?.score.label ?? null, to: score.label, tip, oldTip: correcting.dart?.tip ?? null }, correcting.image);
    if (correcting.dart) t.correctDart(correcting.dart.id, tip, score);
    else t.addManualDart(tip, score);
    if (found.done) {
      // a finished visit: update the statistics and the stored training image
      countLateCorrection(wasCorrected);
      void storeTraining(found.visit);
    }
    setCorrecting(null);
    refresh();
  };

  /** One tap on a field offered for an unsure dart. */
  const pickField = (visitId: number, dart: TrackedDart, field: NearField) => {
    const p = pipelineRef.current;
    const found = findVisit(visitId);
    if (!p || !found) return;
    const wasCorrected = found.visit.darts.some((d) => d.corrected);
    const changed = field.score.label !== dart.score.label;
    log("picked", { visit: visitId, dart: dart.id, from: dart.score.label, to: field.score.label });
    const live = p.tracker.pickField(dart.id, field);
    if (found.done && live) {
      // the visit was sent before the answer: send the dart again with it
      const crop = p.dartCrops.get(dart.id);
      if (crop) sendDart(visitId, live, crop, p.view);
      if (changed) countLateCorrection(wasCorrected);
      void storeTraining(found.visit);
    }
    refresh();
  };

  const deleteDart = () => {
    const t = pipelineRef.current?.tracker;
    if (!t || !correcting?.dart) return;
    const found = findVisit(correcting.visitId);
    if (found && !found.done) t.removeDart(correcting.dart.id);
    else if (found) t.correctDart(correcting.dart.id, null, { segment: 0, multiplier: 0, points: 0, label: "0" });
    setCorrecting(null);
    refresh();
  };

  const newLeg = () => {
    const p = pipelineRef.current;
    if (!p) return;
    practiceFrom.current = carried.current.length + p.tracker.history.length;
    refresh();
  };

  const nextVisit = () => {
    const p = pipelineRef.current;
    const video = videoRef.current;
    if (!p || !video) return;
    const full = fullGrab.current!.grab(video);
    const events = p.tracker.forceNextVisit(p.warp(full));
    handleEvents(events, -1);
    setStatus("Bereit – wirf!");
    refresh();
  };

  // ------------------------------------------------------------------ overlay

  useEffect(() => {
    // live picture with the board lines: while playing, and while setting up (to aim the camera)
    const setupCal = phase === "auto" && setupPoints && videoRef.current?.videoWidth ? calibrate(setupPoints, videoRef.current.videoWidth, videoRef.current.videoHeight) : null;
    const lines = phase === "live" ? cal : setupCal && !validateCalibration(setupCal) ? setupCal : null;
    if (!lines || (phase === "live" && !showPreview)) {
      const cv = overlayRef.current;
      cv?.getContext("2d")?.clearRect(0, 0, cv.width, cv.height);
      return;
    }
    let raf = 0;
    const draw = () => {
      const cv = overlayRef.current;
      const video = videoRef.current;
      if (cv && video && video.videoWidth) {
        const r = video.getBoundingClientRect();
        const dpr = window.devicePixelRatio || 1;
        if (cv.width !== Math.round(r.width * dpr)) {
          cv.width = Math.round(r.width * dpr);
          cv.height = Math.round(r.height * dpr);
        }
        const ctx = cv.getContext("2d")!;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, r.width, r.height);
        const s = Math.min(r.width / video.videoWidth, r.height / video.videoHeight);
        const ox = (r.width - video.videoWidth * s) / 2;
        const oy = (r.height - video.videoHeight * s) / 2;
        // while playing, follow the camera as the station sees it now (drift, knocks)
        const b2i = phase === "live" && pipelineRef.current ? pipelineRef.current.boardToImage : lines.boardToImage;
        const toScreen: Mat3 = mul3([s, 0, ox, 0, s, oy, 0, 0, 1], b2i);
        drawBoardWires(ctx, toScreen, phase === "auto" ? "rgba(0,255,140,0.9)" : "rgba(0,255,140,0.45)", phase === "auto" ? 1.5 : 1, phase === "auto");
        const t = phase === "live" ? pipelineRef.current?.tracker : null;
        if (t) {
          for (const d of t.visit.darts) {
            if (!d.tip) continue;
            const ip = applyH(b2i, d.tip);
            drawMarker(ctx, { x: ip.x * s + ox, y: ip.y * s + oy }, d.corrected ? "#38bdf8" : "#facc15", d.score.label, 6);
          }
        }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [phase, cal, showPreview, setupPoints]);

  // ------------------------------------------------------------------ render

  const updateOptions = (o: Options) => {
    setOptions(o);
    saveOptions(o);
    if (pipelineRef.current) pipelineRef.current.tracker.ignoreShadows = o.ignoreShadows;
  };

  const download = async () => {
    const blob = await exportZip();
    saveBlob(blob, `darts-trainingsdaten-${new Date().toISOString().slice(0, 10)}.zip`);
  };

  const toggleRecording = () => {
    if (recorder.current) {
      recorder.current.stop();
      return;
    }
    const stream = streamRef.current;
    if (!stream) return;
    const r = recordTestVideo(stream, 90, (ok) => {
      recorder.current = null;
      setRecording(false);
      flash(ok ? "Testvideo gespeichert (Downloads / Dateien-App)." : "Testvideo konnte nicht gespeichert werden.");
    });
    if (!r) {
      flash("Dieses Gerät kann kein Video aufnehmen.");
      return;
    }
    recorder.current = r;
    setRecording(true);
    setMenu(false);
    flash("Testvideo läuft (max. 90 s). Jetzt normal werfen und ziehen.");
  };

  /** Pack what the station saw and did into a zip the player can send to Claude. */
  const makeReport = async () => {
    setMenu(false);
    setReport("building");
    try {
      const video = videoRef.current;
      const now = video && video.videoWidth && fullGrab.current ? fullGrab.current.grab(video) : null;
      const file = await buildReport(pipelineRef.current, now, {
        phase,
        stats,
        options,
        cameraInfo,
        zoom: zoomRange(streamRef.current),
        video: video ? [video.videoWidth, video.videoHeight] : null,
        stored: loadCalibration(),
        diag,
      });
      setReport(file);
    } catch (e) {
      console.error(e);
      setReport(null);
      flash("Bericht konnte nicht erstellt werden.");
    }
  };

  const shareReport = async (file: File) => {
    const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
    if (nav.share && nav.canShare?.({ files: [file] })) {
      try {
        await nav.share({ files: [file], title: "Darts-Bericht für Claude" });
        return;
      } catch (e) {
        if ((e as Error).name === "AbortError") return;
      }
    }
    saveBlob(file, file.name);
  };

  const pct = stats.visits ? Math.round((100 * (stats.visits - stats.visitsCorrected)) / stats.visits) : null;

  const openCorrection = (visitId: number, dart: TrackedDart | null) => {
    const p = pipelineRef.current;
    const found = findVisit(visitId);
    if (!p || !found) return;
    const live = dart ? (found.visit.darts.find((d) => d.id === dart.id) ?? dart) : null;
    let image = (live && p.recent.get(live.frame)?.canonical) || p.lastSettled?.canonical || null;
    if (!image) {
      // no still picture yet: take the current camera picture, so a dart can always be placed in the picture
      const video = videoRef.current;
      try {
        if (video && video.videoWidth === p.cal.imageWidth && video.videoHeight === p.cal.imageHeight) image = p.warp(fullGrab.current!.grab(video));
      } catch {
        image = null;
      }
    }
    setCorrecting({
      visitId,
      dart: live,
      image,
      view: p.view,
      others: found.visit.darts.filter((d) => d.tip && d.id !== live?.id).map((d) => d.tip!),
    });
  };

  // unsure darts of this visit, and of the last one: the darts are often pulled before anybody looks at the phone
  const questions = [...(history[0] ? [history[0]] : []), ...(current ? [current] : [])].flatMap((v) =>
    v.darts.flatMap((dart, i) => {
      const choices = fieldChoices(dart);
      return choices.length ? [{ visitId: v.id, dart, choices, title: `${v.done ? "Letzte Aufnahme, " : ""}Dart ${i + 1}` }] : [];
    }),
  );

  return (
    <div className="mx-auto flex w-full max-w-[640px] flex-col gap-3 p-3 pb-10" style={{ paddingTop: "max(env(safe-area-inset-top), 12px)" }}>
      <header className="flex items-center justify-between">
        <Link href="/" className="text-sm text-foreground/60">
          ← Start
        </Link>
        <h1 className="text-lg font-bold">Station</h1>
        <button className="rounded-md bg-panel px-3 py-1.5 text-sm" onClick={() => setMenu(!menu)}>
          Menü
        </button>
      </header>

      {/* The video element always exists so the camera can attach to it. */}
      {/* Never display:none – iOS stops delivering frames for hidden videos. */}
      <div
        className={`relative overflow-hidden rounded-xl bg-black ${(phase === "live" && showPreview) || phase === "auto" ? "" : "pointer-events-none fixed left-0 top-0 h-[2px] w-[2px] opacity-[0.01]"}`}
      >
        <video ref={videoRef} playsInline muted className="block max-h-[45dvh] w-full object-contain" />
        <canvas ref={overlayRef} className="pointer-events-none absolute inset-0 h-full w-full" />
        <div className={`absolute right-2 top-2 h-3 w-3 rounded-full ${moving ? "bg-warn" : "bg-accent"}`} title={moving ? "Bewegung" : "ruhig"} />
      </div>

      {phase === "intro" && (
        <div className="flex flex-col gap-4 rounded-xl bg-panel p-4">
          <p>
            Dieses Handy wird zur <b>Kamera-Station</b> für eine Scheibe. Stell es in die Halterung, so dass die ganze Scheibe gut zu sehen ist, und dreh das
            Handy danach nicht mehr.
          </p>
          <ul className="list-disc pl-5 text-sm text-foreground/80">
            <li>Am besten seitlich oder schräg über bzw. unter der Scheibe, 40–80 cm entfernt.</li>
            <li>Gleichmäßiges Licht (z. B. LED-Ring) hilft am meisten.</li>
            <li>Bildschirmdrehung sperren (Kontrollzentrum), damit das Bild nicht springt.</li>
          </ul>
          <button className="rounded-lg bg-accent px-4 py-3 text-lg font-semibold text-black" onClick={start}>
            Kamera starten
          </button>
        </div>
      )}
      {phase === "starting" && <div className="rounded-xl bg-panel p-4">Kamera wird gestartet …</div>}
      {phase === "error" && (
        <div className="flex flex-col gap-3 rounded-xl bg-panel p-4">
          <p className="text-bad">{error}</p>
          <p className="text-sm text-foreground/70">
            Falls Safari den Zugriff verweigert hat: Einstellungen → Safari → Kamera → „Erlauben“. Danach die Seite neu laden.
          </p>
          <button className="rounded-lg bg-accent px-4 py-3 font-semibold text-black" onClick={start}>
            Nochmal versuchen
          </button>
        </div>
      )}

      {phase === "auto" && (
        <AutoSetup
          key={zoomGen}
          grab={grabStill}
          onAccept={acceptCalibration}
          onManual={openManual}
          onCancel={cal ? () => beginLive(cal) : undefined}
          onPoints={onSetupPoints}
        />
      )}
      {phase === "auto" && zoom && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-panel p-3 text-sm">
          <span>
            Zoom <b className="tabular-nums">{zoom.value.toFixed(1)}×</b>
            <span className="text-foreground/60">{autoZoomOn ? " – stellt sich selbst ein" : ""}</span>
          </span>
          <button
            className="rounded-lg bg-background px-4 py-2 text-lg"
            aria-label="Weiter weg zoomen"
            onClick={() => {
              setAuto(false);
              void changeZoom(zoom.value / 1.2);
            }}
          >
            −
          </button>
          <button
            className="rounded-lg bg-background px-4 py-2 text-lg"
            aria-label="Näher heran zoomen"
            onClick={() => {
              setAuto(false);
              void changeZoom(zoom.value * 1.2);
            }}
          >
            +
          </button>
          {!autoZoomOn && (
            <button
              className="rounded-lg bg-background px-3 py-2"
              onClick={() => {
                setAuto(true);
                zoomedAt.current = 0;
                setZoomState(zoomRange(streamRef.current));
              }}
            >
              Automatisch
            </button>
          )}
        </div>
      )}
      {phase === "auto" && notice && <div className="rounded-md bg-sky-950 px-3 py-2 text-sm">{notice}</div>}
      {phase === "auto" && zoomSupported === false && (
        <p className="px-1 text-xs text-foreground/60">
          Dieses iPhone lässt die Webseite nicht zoomen. Ist die Scheibe klein im Bild, stell das Handy näher an die Scheibe.
        </p>
      )}

      {phase === "calibrate" && calFrame && (
        <Calibrator
          frame={calFrame}
          initial={manualStart}
          onRetake={() => setCalFrame(fullGrab.current!.grab(videoRef.current!))}
          onCancel={() => openAutoSetup()}
          onDone={(pts) => acceptCalibration(pts, calFrame)}
        />
      )}

      {phase === "live" && current && (
        <>
          {recording && (
            <button className="flex items-center justify-between rounded-xl bg-bad/20 px-4 py-3 text-left" onClick={toggleRecording}>
              <span>
                <span className="text-bad">●</span> Testvideo läuft
              </span>
              <span className="font-semibold">Beenden</span>
            </button>
          )}
          {practice && (
            <section className="rounded-xl bg-panel p-3">
              <div className="flex items-end justify-between">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-foreground/60">
                    501 · Doppel-Aus · Leg {practice.done.length + 1}
                  </div>
                  <div className={`text-6xl font-black tabular-nums leading-none ${practice.won ? "text-accent" : practice.bust ? "text-warn" : ""}`}>
                    {practice.won ? "Check!" : practice.remaining}
                  </div>
                </div>
                <div className="text-right text-sm text-foreground/70">
                  <div>
                    Ø <b className="tabular-nums text-foreground">{practice.average === null ? "–" : practice.average.toFixed(1)}</b>
                  </div>
                  <div className="tabular-nums">{practice.darts} Darts</div>
                </div>
              </div>
              <div className="mt-2 min-h-6 text-sm">
                {practice.won ? (
                  <span className="text-accent">
                    Leg geschafft in {practice.won.darts} Darts mit {practice.won.checkout} Check-out! Darts ziehen, dann startet das nächste Leg.
                  </span>
                ) : practice.bust ? (
                  <span className="text-warn">Überworfen – du bleibst auf {practice.remaining}.</span>
                ) : practice.checkout ? (
                  <span>
                    Weg zum Finish: <b>{practice.checkout}</b>
                  </span>
                ) : practice.remaining <= 170 && practice.dartsLeft > 0 ? (
                  <span className="text-foreground/60">Mit {practice.dartsLeft === 1 ? "einem Dart" : `${practice.dartsLeft} Darts`} nicht zu checken.</span>
                ) : null}
              </div>
              {practice.done.length > 0 && (
                <div className="mt-1 text-xs text-foreground/60">
                  Fertige Legs: {practice.done.map((l) => `${l.darts} Darts`).join(", ")} · bestes {Math.min(...practice.done.map((l) => l.darts))} Darts
                </div>
              )}
              <div className="mt-2 flex flex-wrap gap-2">
                <button className="rounded-lg bg-background px-3 py-2 text-sm" onClick={newLeg}>
                  Neues Leg (wieder 501)
                </button>
                <button className="rounded-lg bg-background px-3 py-2 text-sm" onClick={() => saveCaller({ ...loadCaller(), on: !callerPrefs.on })}>
                  Ansage {callerPrefs.on ? "ausschalten" : "einschalten"}
                </button>
              </div>
            </section>
          )}

          <section className="rounded-xl bg-panel p-3">
            <div className="mb-2 flex items-center justify-between">
              <div className={`text-base font-semibold ${status.includes("fehlt") || status.includes("verdeckt") || status.includes("verschoben") ? "text-warn" : ""}`}>{status}</div>
              <div className="text-3xl font-black tabular-nums">{current.total}</div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {[0, 1, 2].map((i) => {
                const d = current.darts[i];
                return (
                  <button
                    key={i}
                    className={`flex h-20 flex-col items-center justify-center rounded-lg border text-2xl font-bold tabular-nums ${
                      d ? (d.corrected ? "border-sky-400 bg-sky-950" : d.uncertain ? "border-warn bg-background" : "border-white/10 bg-background") : "border-dashed border-white/20 text-foreground/30"
                    }`}
                    onClick={() => openCorrection(current.id, d ?? null)}
                  >
                    {d ? d.score.label : "–"}
                    <span className={`text-[11px] ${d?.uncertain && !d.corrected ? "font-semibold text-warn" : "font-normal text-foreground/50"}`}>
                      {d ? (d.source === "late" ? "nachgetragen" : d.corrected ? "korrigiert" : waitsForPull(d) ? "verdeckt – wartet" : d.uncertain ? "unsicher – prüfen" : "antippen = ändern") : "hinzufügen"}
                    </span>
                  </button>
                );
              })}
            </div>
            {questions.length > 0 && (
              <div className="mt-2 flex flex-col gap-2">
                {questions.map((q) => (
                  <FieldChoice key={q.dart.id} title={q.title} choices={q.choices} onPick={(f) => pickField(q.visitId, q.dart, f)} onOther={() => openCorrection(q.visitId, q.dart)} />
                ))}
              </div>
            )}
            {notice && <div className="mt-2 rounded-md bg-sky-950 px-3 py-2 text-sm">{notice}</div>}
            <div className="mt-3 flex gap-2">
              <button className="flex-1 rounded-lg bg-background px-3 py-3 font-semibold" onClick={nextVisit}>
                Weiter (nächste Aufnahme)
              </button>
            </div>
          </section>

          <section className="rounded-xl bg-panel p-3" data-section="history">
            <h2 className="mb-2 text-sm font-semibold text-foreground/70">Letzte Aufnahmen</h2>
            {history.length === 0 && <div className="text-sm text-foreground/50">Noch keine.</div>}
            <div className="flex flex-col gap-1.5">
              {history.map((v) => (
                <div key={v.id} className="flex items-center gap-2">
                  <div className="w-10 text-right text-lg font-bold tabular-nums">{v.total}</div>
                  {v.darts.map((d) => (
                    <button
                      key={d.id}
                      className={`min-w-14 rounded-md px-2 py-1.5 text-sm tabular-nums ${d.corrected ? "bg-sky-950" : "bg-background"}`}
                      onClick={() => openCorrection(v.id, d)}
                    >
                      {d.score.label}
                    </button>
                  ))}
                  {v.corrected && <span className="text-xs text-sky-400">korrigiert</span>}
                </div>
              ))}
            </div>
          </section>

          <section className="rounded-xl bg-panel p-3 text-sm">
            <div className="flex justify-between">
              <span>Ohne Korrektur richtig</span>
              <b className={pct === null ? "" : pct >= 90 ? "text-accent" : "text-warn"}>
                {pct === null ? "–" : `${pct} %`} <span className="font-normal text-foreground/50">({stats.visits - stats.visitsCorrected} von {stats.visits} Aufnahmen)</span>
              </b>
            </div>
            <div className="mt-1 flex justify-between text-foreground/60">
              <span>Ziel</span>
              <span>100 %</span>
            </div>
            <div className="mt-1 flex justify-between text-foreground/60">
              <span>Licht / Bildrauschen</span>
              <span className={diag.brightness < 50 ? "text-warn" : ""}>
                {diag.brightness < 50 ? "zu dunkel" : diag.brightness > 220 ? "zu hell" : "ok"} ({diag.brightness}) / {diag.noise}
              </span>
            </div>
            <div className="mt-1 flex justify-between text-foreground/60">
              <span>Standbilder geprüft / Darts gefunden</span>
              <span>
                {diag.settles} / {diag.darts}
              </span>
            </div>
            <div className="mt-1 flex justify-between text-foreground/60">
              <span>Kamera neu gestartet</span>
              <span>{cameraInfo ? `${cameraInfo.restarts}× (zuletzt: ${cameraInfo.reason})` : "nie"}</span>
            </div>
            <div className="mt-1 flex justify-between text-foreground/60">
              <span>KI-Modell für die Spitze</span>
              <span>{modelState === "ready" ? "aktiv" : modelState === "loading" ? "lädt …" : "nicht vorhanden"}</span>
            </div>
            <div className="mt-1 flex justify-between text-foreground/60">
              <span>Gespeicherte Trainingsbilder</span>
              <span>{samples}</span>
            </div>
          </section>
          {options.showDebug && <canvas ref={debugRef} className="w-full rounded-xl" />}
        </>
      )}

      {report && (
        <div className="fixed inset-x-0 bottom-0 z-30 mx-auto max-w-[640px] p-3">
          <div className="flex flex-col gap-2 rounded-xl border border-white/10 bg-panel p-3 shadow-lg">
            {report === "building" ? (
              <div>Bericht wird erstellt …</div>
            ) : (
              <>
                <div className="text-sm">
                  <b>Bericht für Claude ist fertig</b> ({Math.round(report.size / 1024)} KB). Tippe auf „Teilen“ und schick die Datei im Chat an Claude, oder sichere sie in
                  „Dateien“.
                </div>
                <div className="flex gap-2">
                  <button className="flex-1 rounded-lg bg-accent px-4 py-3 font-semibold text-black" onClick={() => void shareReport(report)}>
                    Teilen
                  </button>
                  <button className="rounded-lg bg-background px-4 py-3" onClick={() => setReport(null)}>
                    Schließen
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {menu && (
        <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/60" onClick={() => setMenu(false)}>
          <div className="w-full max-w-[480px] rounded-t-2xl bg-background p-4 pb-10" onClick={(e) => e.stopPropagation()}>
            <h2 className="mb-3 text-lg font-bold">Menü</h2>
            <div className="flex flex-col gap-2">
              {(phase === "live" || phase === "auto") && (
                <button className="rounded-lg bg-accent px-4 py-3 text-left font-semibold text-black" onClick={() => void makeReport()}>
                  Bericht für Claude erstellen
                </button>
              )}
              {phase === "live" && (
                <button className="rounded-lg bg-panel px-4 py-3 text-left" onClick={() => { setMenu(false); openAutoSetup(); }}>
                  Scheibe neu suchen
                </button>
              )}
              {(phase === "live" || phase === "auto") && (
                <button
                  className="rounded-lg bg-panel px-4 py-3 text-left"
                  onClick={() => {
                    setMenu(false);
                    void restartCamera("von Hand");
                  }}
                >
                  Kamera neu starten
                </button>
              )}
              {phase === "live" && (
                <button className="rounded-lg bg-panel px-4 py-3 text-left" onClick={() => setShowPreview(!showPreview)}>
                  Kamerabild {showPreview ? "ausblenden" : "einblenden"}
                </button>
              )}
              <label className="flex items-center justify-between rounded-lg bg-panel px-4 py-3">
                <span>Schatten-Filter (empfohlen)</span>
                <input type="checkbox" checked={options.ignoreShadows} onChange={(e) => updateOptions({ ...options, ignoreShadows: e.target.checked })} />
              </label>
              <label className="flex items-center justify-between rounded-lg bg-panel px-4 py-3">
                <span>Claude schaut mit (Bilder und Protokoll online)</span>
                <input
                  type="checkbox"
                  checked={options.shareWithClaude}
                  onChange={(e) => {
                    updateOptions({ ...options, shareWithClaude: e.target.checked });
                    configureUpload(e.target.checked, sessionId.current);
                  }}
                />
              </label>
              <label className="flex items-center justify-between rounded-lg bg-panel px-4 py-3">
                <span>Trainingsbilder speichern</span>
                <input type="checkbox" checked={options.saveTraining} onChange={(e) => updateOptions({ ...options, saveTraining: e.target.checked })} />
              </label>
              <label className="flex items-center justify-between rounded-lg bg-panel px-4 py-3">
                <span>Technik-Ansicht</span>
                <input type="checkbox" checked={options.showDebug} onChange={(e) => updateOptions({ ...options, showDebug: e.target.checked })} />
              </label>
              <button className="rounded-lg bg-panel px-4 py-3 text-left" onClick={download}>
                Trainingsdaten herunterladen ({samples} Bilder)
              </button>
              {phase === "live" && (
                <button className="rounded-lg bg-panel px-4 py-3 text-left" onClick={toggleRecording}>
                  {recording ? "Testvideo beenden und speichern" : "Testvideo aufnehmen (für Claude)"}
                </button>
              )}
              <button
                className="rounded-lg bg-panel px-4 py-3 text-left"
                onClick={() => {
                  const s = { visits: 0, visitsCorrected: 0, darts: 0, dartsCorrected: 0 };
                  saveStats(s);
                  setStats(s);
                }}
              >
                Trefferquote zurücksetzen
              </button>
              <button
                className="rounded-lg bg-panel px-4 py-3 text-left text-bad"
                onClick={async () => {
                  if (window.confirm("Alle gespeicherten Trainingsbilder auf diesem Handy löschen?")) {
                    await clearSamples();
                    setSamples(0);
                  }
                }}
              >
                Trainingsbilder löschen
              </button>
            </div>
          </div>
        </div>
      )}

      {correcting && (
        <CorrectionDialog
          title={correcting.dart ? "Dart korrigieren" : "Dart hinzufügen"}
          image={correcting.image}
          view={correcting.view}
          tip={correcting.dart?.tip ?? null}
          others={correcting.others}
          onSave={applyCorrection}
          onDelete={correcting.dart ? deleteDart : undefined}
          onClose={() => setCorrecting(null)}
        />
      )}
    </div>
  );
}

/** Technical view: the top-down board with the last change mask and the detected tips. */
function drawDebug(cv: HTMLCanvasElement, p: StationPipeline) {
  const f = p.lastSettled;
  const d = p.tracker.lastDiff;
  if (!f) return;
  const img = new ImageData(new Uint8ClampedArray(f.canonical.data), f.canonical.width, f.canonical.height);
  if (d) {
    for (let i = 0; i < d.mask.length; i++) {
      if (!d.mask[i]) continue;
      img.data[i * 4] = 255;
      img.data[i * 4 + 1] >>= 1;
      img.data[i * 4 + 2] >>= 1;
    }
  }
  cv.width = img.width;
  cv.height = img.height;
  const ctx = cv.getContext("2d")!;
  ctx.putImageData(img, 0, 0);
  const foot = boardToCanonical(p.view, p.cal.cameraFoot);
  for (const dart of p.tracker.visit.darts) {
    if (!dart.tip) continue;
    const c = boardToCanonical(p.view, dart.tip);
    drawMarker(ctx, c, "#22c55e", dart.score.label, 6);
    ctx.strokeStyle = "rgba(255,255,0,0.5)";
    ctx.beginPath();
    ctx.moveTo(c.x, c.y);
    ctx.lineTo(foot.x, foot.y);
    ctx.stroke();
  }
}
