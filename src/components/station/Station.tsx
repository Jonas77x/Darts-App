"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Point, Score } from "@/vision/board";
import { boardToCanonical, calibrate, validateCalibration, type Calibration, type CanonicalView } from "@/vision/calibration";
import { applyH, mul3, type Mat3 } from "@/vision/homography";
import type { RGBAImage } from "@/vision/image";
import { StationPipeline } from "@/vision/pipeline";
import { visitTotal, type TrackedDart, type TrackerEvent, type Visit } from "@/vision/tracker";
import { FrameGrabber, keepAwake, startCamera, stopCamera } from "@/lib/camera";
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
import { callerLang, say } from "@/lib/caller";
import type { Dart } from "@/game/x01";

type Phase = "intro" | "starting" | "auto" | "calibrate" | "live" | "error";

/** Everything the correction dialog needs, captured when it opens. */
type Correcting = { visitId: number; dart: TrackedDart | null; image: RGBAImage | null; view: CanonicalView; others: Point[] };

type VisitView = { id: number; darts: TrackedDart[]; phase: Visit["phase"]; total: number; done: boolean; corrected: boolean };

const TICK_MS = 80;
const SMALL_WIDTH = 320;

const visitDarts = (v: Visit): Dart[] => v.darts.map((d) => d.score);
const openDarts = (v: Visit): Dart[] => v.darts.filter((d) => d.source !== "missing").map((d) => d.score);

/** The 501 state with the given visit as the last (open) one. */
function visitState(p: StationPipeline, v: Visit, carried: Dart[][], from: number): PracticeState {
  const all = [...carried, ...p.tracker.history.map(visitDarts)];
  const k = p.tracker.history.indexOf(v);
  const before = k >= 0 ? all.slice(0, carried.length + k) : all;
  return practice501(before.slice(from), openDarts(v));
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
  /** Ticks for which the camera picture has had another size (phone turned). */
  const sizeChangedTicks = useRef(0);
  const tipModel = useRef<RunModel | null>(null);
  const timer = useRef<number | null>(null);
  const wake = useRef<{ release: () => void } | null>(null);
  const sessionId = useRef("");
  /** Visit id -> frame index whose image holds all its darts (for training data). */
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
  const [options, setOptions] = useState<Options>({ ignoreShadows: true, saveTraining: true, showDebug: false });
  const [samples, setSamples] = useState(0);
  const [modelState, setModelState] = useState<"loading" | "ready" | "none">("loading");
  const [showPreview, setShowPreview] = useState(true);
  const [menu, setMenu] = useState(false);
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

  useEffect(() => {
    sessionId.current = `s${Date.now().toString(36)}`;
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
      streamRef.current = await startCamera(video);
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
          const moved =
            found && found.quality >= GOOD_QUALITY && Math.max(...found.points.map((p, i) => Math.hypot(p.x - stored.points[i].x, p.y - stored.points[i].y))) > 0.02 * stored.width;
          if (!moved) {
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
    setPhase("auto");
  };

  const grabStill = useCallback(() => fullGrab.current!.grab(videoRef.current!), []);

  const acceptCalibration = (pts: Point[], frame: RGBAImage) => {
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
    const old = pipelineRef.current;
    if (old) carried.current.push(...old.tracker.history.map((v) => v.darts.map((d) => d.score)));
    setCal(c);
    const opts = loadOptions();
    const p = new StationPipeline(c, { ignoreShadows: opts.ignoreShadows });
    p.tipModel = tipModel.current;
    pipelineRef.current = p;
    visitFrame.current.clear();
    const video = videoRef.current!;
    p.resetEmpty(fullGrab.current!.grab(video));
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
    const old = pipelineRef.current?.cal;
    if (!found || found.quality < GOOD_QUALITY || !old) return false;
    const stored = loadCalibration();
    const moved = !stored || Math.max(...found.points.map((q, i) => Math.hypot(q.x - stored.points[i].x, q.y - stored.points[i].y))) > 0.01 * full.width;
    if (!moved) return false;
    saveCalibration({ points: found.points, width: full.width, height: full.height });
    lastRelocate.current = -1;
    beginLive(calibrate(found.points, full.width, full.height));
    flash("Kamera hat sich bewegt – Scheibe automatisch neu gefunden.");
    return true;
  };

  /**
   * Keep the camera running: iOS sometimes pauses the video (an overlay, a
   * spoken announcement, the phone taken in hand) or ends the camera track.
   */
  const keepCameraAlive = async (video: HTMLVideoElement): Promise<boolean> => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || track.readyState === "ended") {
      if (restarting.current) return false;
      restarting.current = true;
      try {
        stopCamera(streamRef.current);
        streamRef.current = await startCamera(video);
        flash("Kamera neu gestartet.");
      } catch (e) {
        console.error(e);
      } finally {
        restarting.current = false;
      }
      return false;
    }
    if (video.paused) {
      video.play().catch(() => {});
      return false;
    }
    return video.readyState >= 2;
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
    if (!(await keepCameraAlive(video))) return;
    if (video.videoWidth !== p.cal.imageWidth || video.videoHeight !== p.cal.imageHeight) {
      // The picture turned (phone taken in hand without rotation lock). If it
      // stays like that, find the board again in the new picture.
      sizeChangedTicks.current++;
      setStatus("Kamerabild hat sich gedreht – Handy wieder in die Halterung stellen.");
      if (sizeChangedTicks.current * TICK_MS > 2500) {
        sizeChangedTicks.current = 0;
        lastRelocate.current = -1;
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
      const st = p.tick(small, video.currentTime * 1000);
      setMoving(st.moving);
      setDiag((d) => ({ ...d, settles: p.settleCount, noise: Math.round(st.noise * 10) / 10, brightness: Math.round(st.brightness) }));
      if (st.settled) {
        const full = fullGrab.current!.grab(video);
        const { events, frame } = await p.settleRefined(full, video.currentTime * 1000);
        handleEvents(events, frame.index);
        if (events.some((e) => e.type === "camera-moved") && relocate(full)) return;
        if (debugRef.current && loadOptions().showDebug) drawDebug(debugRef.current, p);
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
          flash(`Dart nachgebessert: ${e.before.label} → ${e.dart.score.label}`);
          break;
        case "visit-done":
          onVisitDone(e.visit);
          setStatus("Bereit – wirf!");
          break;
        case "camera-realigned": {
          const full = p.lastSettled?.full;
          if (full) saveCalibration({ points: p.currentPoints(), width: full.width, height: full.height });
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
    if (events.length) refresh();
    void p;
  };

  /** Caller: the score after the third dart (a bust or a checkout right away), like on TV. */
  const announce = (p: StationPipeline, events: TrackerEvent[]) => {
    const doneEv = events.find((e) => e.type === "visit-done");
    const v = doneEv && doneEv.type === "visit-done" ? doneEv.visit : p.tracker.visit;
    if (called.current.has(v.id) || v.darts.length === 0) return;
    const st = visitState(p, v, carried.current, practiceFrom.current);
    const real = v.darts.filter((d) => d.source !== "missing").length;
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

  const applyCorrection = (tip: Point | null, score: Score) => {
    const t = pipelineRef.current?.tracker;
    if (!t || !correcting) return;
    const found = findVisit(correcting.visitId);
    if (!found) return;
    const wasCorrected = found.visit.darts.some((d) => d.corrected);
    if (correcting.dart) t.correctDart(correcting.dart.id, tip, score);
    else t.addManualDart(tip, score);
    if (found.done) {
      // a finished visit: update the statistics and the stored training image
      const s = loadStats();
      if (!wasCorrected) s.visitsCorrected++;
      s.dartsCorrected++;
      saveStats(s);
      setStats(s);
      void storeTraining(found.visit);
    }
    setCorrecting(null);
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

  const pct = stats.visits ? Math.round((100 * (stats.visits - stats.visitsCorrected)) / stats.visits) : null;

  const openCorrection = (visitId: number, dart: TrackedDart | null) => {
    const p = pipelineRef.current;
    const found = findVisit(visitId);
    if (!p || !found) return;
    const live = dart ? (found.visit.darts.find((d) => d.id === dart.id) ?? dart) : null;
    const image = (live && p.recent.get(live.frame)?.canonical) || p.lastSettled?.canonical || null;
    setCorrecting({
      visitId,
      dart: live,
      image,
      view: p.view,
      others: found.visit.darts.filter((d) => d.tip && d.id !== live?.id).map((d) => d.tip!),
    });
  };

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
          grab={grabStill}
          onAccept={acceptCalibration}
          onManual={openManual}
          onCancel={cal ? () => beginLive(cal) : undefined}
          onPoints={setSetupPoints}
        />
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
              <button className="mt-2 rounded-lg bg-background px-3 py-2 text-sm" onClick={newLeg}>
                Neues Leg (wieder 501)
              </button>
            </section>
          )}

          <section className="rounded-xl bg-panel p-3">
            <div className="mb-2 flex items-center justify-between">
              <div className={`text-base font-semibold ${status.includes("fehlt") || status.includes("verschoben") ? "text-warn" : ""}`}>{status}</div>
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
                    <span className="text-[11px] font-normal text-foreground/50">
                      {d ? (d.source === "late" ? "nachgetragen" : d.corrected ? "korrigiert" : d.uncertain ? "knapp – prüfen" : "antippen = ändern") : "hinzufügen"}
                    </span>
                  </button>
                );
              })}
            </div>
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
              <span>90 %</span>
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

      {menu && (
        <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/60" onClick={() => setMenu(false)}>
          <div className="w-full max-w-[480px] rounded-t-2xl bg-background p-4 pb-10" onClick={(e) => e.stopPropagation()}>
            <h2 className="mb-3 text-lg font-bold">Menü</h2>
            <div className="flex flex-col gap-2">
              {phase === "live" && (
                <button className="rounded-lg bg-panel px-4 py-3 text-left" onClick={() => { setMenu(false); openAutoSetup(); }}>
                  Scheibe neu suchen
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
