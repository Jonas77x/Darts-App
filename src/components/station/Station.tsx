"use client";

import Link from "next/link";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { boardToCanonical } from "@/vision/calibration";
import type { StationPipeline } from "@/vision/pipeline";
import { waitsForPull, type TrackedDart, type TrackerEvent } from "@/vision/tracker";
import { useCheckoutPref } from "@/lib/viewPrefs";
import { loadCalibration, loadOptions, saveOptions, type Options } from "@/lib/settings";
import { exportZip, clearSamples } from "@/lib/trainingStore";
import { drawMarker } from "@/lib/overlay";
import { recordTestVideo, saveBlob, type TestRecording } from "@/lib/recorder";
import CorrectionDialog from "./CorrectionDialog";
import { CameraSetup } from "./CameraSetup";
import { LivePicture } from "./LivePicture";
import { practice501, type PracticeState } from "@/game/practice";
import { callPhrase, type Phrase } from "@/game/caller";
import { checkoutLabel, type CheckoutLevel } from "@/game/checkout";
import { callerLang, loadCaller, saveCaller, say, useCallerPrefs } from "@/lib/caller";
import { detector, useDetector, type Correcting, type DetectorState, type VisitView } from "@/lib/detector";
import { configureUpload } from "@/lib/stationUpload";
import { adminHere } from "@/data/member";
import { buildReport } from "@/lib/report";
import type { Dart } from "@/game/x01";

/** How many finished visits the page lists. */
const LISTED = 8;

const visitDarts = (v: VisitView): Dart[] => v.darts.map((d) => d.score);
const openDarts = (v: VisitView): Dart[] => v.darts.filter((d) => d.source !== "missing").map((d) => d.score);

/** The 501 state with the given visit as the last (open) one. Visits up to `after` belong to an earlier leg. */
function visitState(done: VisitView[], v: VisitView, after: number, level?: CheckoutLevel): PracticeState {
  return practice501(done.filter((x) => x.id > after && x.id < v.id).map(visitDarts), openDarts(v), undefined, level);
}

/** Test page of the camera station: counts 501 for one person and shows what the station sees. */
export default function Station() {
  const state = useDetector();
  const { phase, error, current, done, status, notice, diag, stats, samples, modelState, cameraInfo } = state;
  const debugRef = useRef<HTMLCanvasElement>(null);
  /** Technical things are only shown to admins. */
  const [admin, setAdmin] = useState(false);
  const [options, setOptions] = useState<Options>({ ignoreShadows: true, saveTraining: true, showDebug: false, shareWithClaude: true });
  const [showPreview, setShowPreview] = useState(true);
  const [menu, setMenu] = useState(false);
  const [report, setReport] = useState<File | "building" | null>(null);
  const callerPrefs = useCallerPrefs();
  const [recording, setRecording] = useState(false);
  const recorder = useRef<TestRecording | null>(null);
  const [correcting, setCorrecting] = useState<Correcting | null>(null);
  /** Last visit before the current leg: from a game played before, or before "Neues Leg". */
  const [legAfter, setLegAfter] = useState(0);
  /** Visits whose score the caller has already announced. */
  const called = useRef(new Set<number>());

  useEffect(() => {
    // Settings live in localStorage, which only exists in the browser.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOptions(loadOptions());
    setAdmin(adminHere());
    setLegAfter(lastVisit(detector().snapshot()));
    return () => detector().stop();
  }, []);

  /** Caller: the score after the third dart (a bust or a checkout right away), like on TV. */
  const announce = useEffectEvent((events: TrackerEvent[]) => {
    const now = detector().snapshot();
    const isDone = events.some((e) => e.type === "visit-done");
    const v = isDone ? now.done.at(-1) : now.current;
    if (!v || called.current.has(v.id) || v.darts.length === 0) return;
    const st = visitState(now.done, v, legAfter);
    const real = v.darts.filter((d) => d.source !== "missing").length;
    // a point is hidden: the score comes once it was seen
    if (!isDone && v.darts.some(waitsForPull)) return;
    if (!isDone && !st.won && !st.bust && real < 3) return;
    const de = callerLang() === "de";
    const phrases: Phrase[] = [];
    if (st.won) phrases.push({ text: de ? "Game Shot und das Leg!" : "Game shot, and the leg!", slow: true });
    else if (st.bust) phrases.push(callPhrase({ kind: "bust" }, de ? "de" : "en"));
    else {
      phrases.push(callPhrase({ kind: "score", points: v.total }, de ? "de" : "en"));
      if (st.remaining <= 170 && checkoutLabel(st.remaining, 3, "double")) phrases.push({ text: de ? `Noch ${st.remaining}.` : `You require ${st.remaining}.` });
    }
    called.current.add(v.id);
    say(phrases);
  });
  useEffect(() => detector().onEvents((events) => announce(events)), []);

  const history = useMemo(() => done.slice(-LISTED).reverse(), [done]);
  const level = useCheckoutPref() === "pro" ? "pro" : "amateur";
  const practice = useMemo(() => (current ? visitState(done, current, legAfter, level) : null), [done, current, legAfter, level]);

  useEffect(() => {
    const p = detector().pipeline;
    if (options.showDebug && debugRef.current && p) drawDebug(debugRef.current, p);
  }, [options.showDebug, diag.settles, current]);

  const updateOptions = (o: Options) => {
    setOptions(o);
    saveOptions(o);
    const p = detector().pipeline;
    if (p) p.tracker.ignoreShadows = o.ignoreShadows;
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
    const { mediaStream: stream, flash } = detector();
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
    const d = detector();
    try {
      const { videoWidth, videoHeight } = d.video;
      const file = await buildReport(d.pipeline, videoWidth ? d.grabStill() : null, {
        phase,
        stats,
        options,
        cameraInfo,
        zoom: d.zoomNow(),
        video: [videoWidth, videoHeight],
        stored: loadCalibration(),
        diag,
      });
      setReport(file);
    } catch (e) {
      console.error(e);
      setReport(null);
      d.flash("Bericht konnte nicht erstellt werden.");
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

  const openCorrection = (visitId: number, dart: TrackedDart | null) => setCorrecting(detector().correcting(visitId, dart));
  const start = () => void detector().start();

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

      {((phase === "live" && showPreview) || phase === "auto") && <LivePicture state={state} videoClass="block max-h-[45dvh] w-full object-contain" />}

      {phase === "off" && (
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

      <CameraSetup state={state} />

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
                <button className="rounded-lg bg-background px-3 py-2 text-sm" onClick={() => setLegAfter(lastVisit(detector().snapshot()))}>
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
              <div className={`text-base font-semibold ${status.includes("verschoben") ? "text-warn" : ""}`}>{status}</div>
              <div className="text-3xl font-black tabular-nums">{current.total}</div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {[0, 1, 2].map((i) => {
                const d = current.darts[i];
                return (
                  <button
                    key={i}
                    className={`flex h-20 flex-col items-center justify-center rounded-lg border text-2xl font-bold tabular-nums ${
                      d ? (d.corrected ? "border-sky-400 bg-sky-950" : "border-white/10 bg-background") : "border-dashed border-white/20 text-foreground/30"
                    }`}
                    onClick={() => openCorrection(current.id, d ?? null)}
                  >
                    {d ? d.score.label : "–"}
                    <span className="text-[11px] font-normal text-foreground/50">
                      {d ? (d.corrected ? "korrigiert" : "antippen = ändern") : "hinzufügen"}
                    </span>
                  </button>
                );
              })}
            </div>
            {notice && <div className="mt-2 rounded-md bg-sky-950 px-3 py-2 text-sm">{notice}</div>}
            <div className="mt-3 flex gap-2">
              <button className="flex-1 rounded-lg bg-background px-3 py-3 font-semibold" onClick={() => detector().nextVisit()}>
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
              <span>Licht</span>
              <span className={diag.brightness < 50 ? "text-warn" : ""}>
                {diag.brightness < 50 ? "zu dunkel" : diag.brightness > 220 ? "zu hell" : "gut"}{admin && ` (${diag.brightness}, Rauschen ${diag.noise})`}
              </span>
            </div>
            {admin && (
              <>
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
                  <span>{modelState === "ready" ? "aktiv" : modelState === "loading" ? "lädt …" : "lädt noch einmal …"}</span>
                </div>
                <div className="mt-1 flex justify-between text-foreground/60">
                  <span>Bilder auf diesem Handy</span>
                  <span>{samples}</span>
                </div>
              </>
            )}
          </section>
          {admin && options.showDebug && <canvas ref={debugRef} className="w-full rounded-xl" />}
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
          <div className="max-h-[90dvh] w-full max-w-[480px] overflow-y-auto rounded-t-2xl bg-background p-4 pb-10" onClick={(e) => e.stopPropagation()}>
            <h2 className="mb-3 text-lg font-bold">Menü</h2>
            <div className="flex flex-col gap-2">
              {phase === "live" && (
                <button className="rounded-lg bg-panel px-4 py-3 text-left" onClick={() => { setMenu(false); detector().openAutoSetup(true); }}>
                  Scheibe neu suchen
                </button>
              )}
              {(phase === "live" || phase === "auto") && (
                <button
                  className="rounded-lg bg-panel px-4 py-3 text-left"
                  onClick={() => {
                    setMenu(false);
                    void detector().restartCamera("von Hand");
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
              <label className="flex items-center justify-between gap-4 rounded-lg bg-panel px-4 py-3">
                <span>
                  Bilder zum Lernen schicken
                  <span className="block pt-1 text-sm text-foreground/70">
                    Die Station schickt Kamerabilder von der Scheibe, damit die Erkennung besser wird. Sehen können sie nur der Admin und Claude, die KI, die diese App baut. Nach 14 Tagen
                    werden sie gelöscht, kleine Ausschnitte von Darts bleiben zum Üben.
                  </span>
                </span>
                <input
                  type="checkbox"
                  checked={options.shareWithClaude}
                  onChange={(e) => {
                    updateOptions({ ...options, shareWithClaude: e.target.checked });
                    configureUpload(e.target.checked, detector().sessionId);
                  }}
                />
              </label>
              <button
                className="rounded-lg bg-panel px-4 py-3 text-left"
                onClick={() => {
                  detector().setStats({ visits: 0, visitsCorrected: 0, darts: 0, dartsCorrected: 0 });
                }}
              >
                Trefferquote zurücksetzen
              </button>
              {admin && (
                <>
                  <h3 className="mt-2 text-sm font-semibold text-foreground/60">Technik (nur für Admins)</h3>
                  {(phase === "live" || phase === "auto") && (
                    <button className="rounded-lg bg-panel px-4 py-3 text-left" onClick={() => void makeReport()}>
                      Bericht für Claude erstellen
                    </button>
                  )}
                  {phase === "live" && (
                    <button className="rounded-lg bg-panel px-4 py-3 text-left" onClick={toggleRecording}>
                      {recording ? "Testvideo beenden und speichern" : "Testvideo aufnehmen (für Claude)"}
                    </button>
                  )}
                  <label className="flex items-center justify-between rounded-lg bg-panel px-4 py-3">
                    <span>Schatten-Filter (empfohlen)</span>
                    <input type="checkbox" checked={options.ignoreShadows} onChange={(e) => updateOptions({ ...options, ignoreShadows: e.target.checked })} />
                  </label>
                  <label className="flex items-center justify-between rounded-lg bg-panel px-4 py-3">
                    <span>Technik-Ansicht</span>
                    <input type="checkbox" checked={options.showDebug} onChange={(e) => updateOptions({ ...options, showDebug: e.target.checked })} />
                  </label>
                  <label className="flex items-center justify-between rounded-lg bg-panel px-4 py-3">
                    <span>Bilder auch auf diesem Handy speichern (die letzten 100 Aufnahmen)</span>
                    <input type="checkbox" checked={options.saveTraining} onChange={(e) => updateOptions({ ...options, saveTraining: e.target.checked })} />
                  </label>
                  <button className="rounded-lg bg-panel px-4 py-3 text-left" onClick={download}>
                    Gespeicherte Bilder herunterladen ({samples})
                  </button>
                  <button
                    className="rounded-lg bg-panel px-4 py-3 text-left text-bad"
                    onClick={async () => {
                      if (window.confirm("Alle gespeicherten Bilder auf diesem Handy löschen?")) {
                        await clearSamples();
                        detector().recountSamples();
                      }
                    }}
                  >
                    Gespeicherte Bilder löschen
                  </button>
                </>
              )}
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
          onSave={(tip, score) => {
            detector().applyCorrection(correcting, tip, score);
            setCorrecting(null);
          }}
          onDelete={
            correcting.dart
              ? () => {
                  detector().deleteDart(correcting);
                  setCorrecting(null);
                }
              : undefined
          }
          onClose={() => setCorrecting(null)}
        />
      )}
    </div>
  );
}

/** Id of the last finished visit (0: none yet). */
function lastVisit(s: DetectorState): number {
  return s.done.at(-1)?.id ?? 0;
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
