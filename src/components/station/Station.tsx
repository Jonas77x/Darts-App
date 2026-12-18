"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Point, Score } from "@/vision/board";
import { boardToCanonical, boardToImagePoint, calibrate, validateCalibration, type Calibration, type CanonicalView } from "@/vision/calibration";
import { mul3, type Mat3 } from "@/vision/homography";
import type { RGBAImage } from "@/vision/image";
import { StationPipeline } from "@/vision/pipeline";
import { visitTotal, type TrackedDart, type TrackerEvent, type Visit } from "@/vision/tracker";
import { FrameGrabber, keepAwake, startCamera, stopCamera } from "@/lib/camera";
import { drawBoardWires, drawMarker } from "@/lib/overlay";
import { loadCalibration, loadOptions, loadStats, saveCalibration, saveOptions, saveStats, type Options, type Stats } from "@/lib/settings";
import { countSamples, exportZip, clearSamples } from "@/lib/trainingStore";
import { saveVisitSample } from "@/lib/trainingCapture";
import Calibrator from "./Calibrator";
import CorrectionDialog from "./CorrectionDialog";

type Phase = "intro" | "starting" | "calibrate" | "live" | "error";

/** Everything the correction dialog needs, captured when it opens. */
type Correcting = { visitId: number; dart: TrackedDart | null; image: RGBAImage | null; view: CanonicalView; others: Point[] };

type VisitView = { id: number; darts: TrackedDart[]; phase: Visit["phase"]; total: number; done: boolean; corrected: boolean };

const TICK_MS = 80;
const SMALL_WIDTH = 320;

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
  const timer = useRef<number | null>(null);
  const wake = useRef<{ release: () => void } | null>(null);
  const sessionId = useRef("");
  /** Visit id -> frame index whose image holds all its darts (for training data). */
  const visitFrame = useRef(new Map<number, number>());
  const savedVisits = useRef(new Map<number, string>());

  const [phase, setPhase] = useState<Phase>("intro");
  const [error, setError] = useState<string | null>(null);
  const [calFrame, setCalFrame] = useState<RGBAImage | null>(null);
  const [cal, setCal] = useState<Calibration | null>(null);
  const [current, setCurrent] = useState<VisitView | null>(null);
  const [history, setHistory] = useState<VisitView[]>([]);
  const [status, setStatus] = useState("Bereit – wirf!");
  const [notice, setNotice] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const [stats, setStats] = useState<Stats>({ visits: 0, visitsCorrected: 0, darts: 0, dartsCorrected: 0 });
  const [options, setOptions] = useState<Options>({ ignoreShadows: false, saveTraining: true, showDebug: false });
  const [samples, setSamples] = useState(0);
  const [showPreview, setShowPreview] = useState(true);
  const [menu, setMenu] = useState(false);
  const [correcting, setCorrecting] = useState<Correcting | null>(null);

  useEffect(() => {
    sessionId.current = `s${Date.now().toString(36)}`;
    // Settings live in localStorage, which only exists in the browser.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStats(loadStats());
    setOptions(loadOptions());
    countSamples().then(setSamples).catch(() => {});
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
          beginLive(c);
          return;
        }
      }
      openCalibration();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase("error");
    }
  };

  const openCalibration = () => {
    stopLoop();
    const video = videoRef.current!;
    setCalFrame(fullGrab.current!.grab(video));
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
  }, []);

  const beginLive = (c: Calibration) => {
    setCal(c);
    const opts = loadOptions();
    const p = new StationPipeline(c, { ignoreShadows: opts.ignoreShadows });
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

  const tick = () => {
    const p = pipelineRef.current;
    const video = videoRef.current;
    if (!p || !video || busy.current || video.readyState < 2) return;
    if (video.videoWidth !== p.cal.imageWidth || video.videoHeight !== p.cal.imageHeight) {
      setStatus("Kamerabild hat sich gedreht oder geändert – bitte neu kalibrieren.");
      return;
    }
    busy.current = true;
    try {
      const h = Math.round((SMALL_WIDTH * video.videoHeight) / video.videoWidth);
      const small = smallGrab.current!.grab(video, SMALL_WIDTH, h);
      const st = p.tick(small);
      setMoving(st.moving);
      if (st.settled) {
        const full = fullGrab.current!.grab(video);
        const { events, frame } = p.settle(full);
        handleEvents(events, frame.index);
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
    for (const e of events) {
      switch (e.type) {
        case "dart":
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
        case "camera-moved":
          setStatus("Kamera verschoben? Bitte neu kalibrieren.");
          break;
        case "occluded":
        case "dart-removed":
          break;
      }
    }
    if (events.length) refresh();
    void p;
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
    if (phase !== "live" || !cal || !showPreview) return;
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
        const toScreen: Mat3 = mul3([s, 0, ox, 0, s, oy, 0, 0, 1], cal.boardToImage);
        drawBoardWires(ctx, toScreen, "rgba(0,255,140,0.45)", 1, false);
        const t = pipelineRef.current?.tracker;
        if (t) {
          for (const d of t.visit.darts) {
            if (!d.tip) continue;
            const ip = boardToImagePoint(cal, d.tip);
            drawMarker(ctx, { x: ip.x * s + ox, y: ip.y * s + oy }, d.corrected ? "#38bdf8" : "#facc15", d.score.label, 6);
          }
        }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [phase, cal, showPreview]);

  // ------------------------------------------------------------------ render

  const updateOptions = (o: Options) => {
    setOptions(o);
    saveOptions(o);
    if (pipelineRef.current) pipelineRef.current.tracker.ignoreShadows = o.ignoreShadows;
  };

  const download = async () => {
    const blob = await exportZip();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `darts-trainingsdaten-${new Date().toISOString().slice(0, 10)}.zip`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10000);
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
      <div className={`relative overflow-hidden rounded-xl bg-black ${phase === "live" && showPreview ? "" : "hidden"}`}>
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

      {phase === "calibrate" && calFrame && (
        <Calibrator
          frame={calFrame}
          initial={loadCalibration()?.width === calFrame.width ? loadCalibration()?.points : null}
          onRetake={() => setCalFrame(fullGrab.current!.grab(videoRef.current!))}
          onCancel={cal ? () => beginLive(cal) : undefined}
          onDone={(pts) => {
            saveCalibration({ points: pts, width: calFrame.width, height: calFrame.height, savedAt: Date.now() });
            beginLive(calibrate(pts, calFrame.width, calFrame.height));
          }}
        />
      )}

      {phase === "live" && current && (
        <>
          <section className="rounded-xl bg-panel p-3">
            <div className="mb-2 flex items-center justify-between">
              <div className={`text-base font-semibold ${status.includes("fehlt") || status.includes("kalibrieren") ? "text-warn" : ""}`}>{status}</div>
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

          <section className="rounded-xl bg-panel p-3">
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
                <button className="rounded-lg bg-panel px-4 py-3 text-left" onClick={() => { setMenu(false); openCalibration(); }}>
                  Neu kalibrieren
                </button>
              )}
              {phase === "live" && (
                <button className="rounded-lg bg-panel px-4 py-3 text-left" onClick={() => setShowPreview(!showPreview)}>
                  Kamerabild {showPreview ? "ausblenden" : "einblenden"}
                </button>
              )}
              <label className="flex items-center justify-between rounded-lg bg-panel px-4 py-3">
                <span>Schatten-Filter (bei Lampe statt LED-Ring)</span>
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
