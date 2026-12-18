"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Point } from "@/vision/board";
import { autoCalibrate, MIN_QUALITY, rotatePoints, type AutoCalibResult } from "@/vision/autocalib";
import { calibrate, validateCalibration } from "@/vision/calibration";
import { computeHomography, mul3, type Mat3 } from "@/vision/homography";
import { calibrationBoardPoints } from "@/vision/board";
import type { RGBAImage } from "@/vision/image";
import { drawBoardWires } from "@/lib/overlay";

type Props = {
  /** Takes a fresh still picture from the camera. */
  grab: () => RGBAImage;
  onAccept: (points: Point[], frame: RGBAImage) => void;
  /** Opens the manual 4-point screen, pre-filled with the automatic result if there is one. */
  onManual: (frame: RGBAImage, points: Point[] | null) => void;
  onCancel?: () => void;
};

type State =
  | { kind: "searching"; attempt: number }
  | { kind: "found"; frame: RGBAImage; result: AutoCalibResult }
  | { kind: "notfound"; frame: RGBAImage; dark: boolean; blank: boolean };

const ATTEMPTS = 4;

function averageBrightness(img: RGBAImage): number {
  let s = 0, n = 0;
  for (let i = 0; i < img.data.length; i += 4 * 37) {
    s += Math.max(img.data[i], img.data[i + 1], img.data[i + 2]);
    n++;
  }
  return n ? s / n : 0;
}

function spread(img: RGBAImage): number {
  let mn = 255, mx = 0;
  for (let i = 0; i < img.data.length; i += 4 * 53) {
    const v = img.data[i + 1];
    if (v < mn) mn = v;
    if (v > mx) mx = v;
  }
  return mx - mn;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Finds the board on its own: takes a picture, looks for the board and its
 * fields, and shows the result with a short picture check (light, distance,
 * angle). The player only confirms.
 */
export default function AutoSetup({ grab, onAccept, onManual, onCancel }: Props) {
  const [state, setState] = useState<State>({ kind: "searching", attempt: 1 });
  const [turn, setTurn] = useState(0);
  const run = useRef(0);

  const search = useCallback(async () => {
    const id = ++run.current;
    let last: RGBAImage | null = null;
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      setState({ kind: "searching", attempt });
      setTurn(0);
      await wait(attempt === 1 ? 300 : 900); // let the camera settle / the screen update
      if (id !== run.current) return;
      const frame = grab();
      last = frame;
      const res = autoCalibrate(frame);
      if (id !== run.current) return;
      if (res && res.quality >= MIN_QUALITY) {
        setState({ kind: "found", frame, result: res });
        return;
      }
    }
    if (last) {
      const b = averageBrightness(last);
      setState({ kind: "notfound", frame: last, dark: b < 40, blank: spread(last) < 12 });
    }
  }, [grab]);

  useEffect(() => {
    const t = setTimeout(() => void search(), 0);
    return () => {
      clearTimeout(t);
      // a counter, not a DOM node: bumping it cancels a running search
      // eslint-disable-next-line react-hooks/exhaustive-deps
      run.current++;
    };
  }, [search]);

  const points = useMemo(() => {
    if (state.kind !== "found") return null;
    if (turn === 0) return state.result.points;
    const H = computeHomography(calibrationBoardPoints(), state.result.points);
    return rotatePoints(H, turn * 36);
  }, [state, turn]);

  const frame = state.kind === "searching" ? null : state.frame;

  return (
    <div className="flex flex-col gap-3">
      {state.kind === "searching" && (
        <div className="rounded-lg bg-panel p-4">
          <div className="text-lg font-semibold">Suche die Scheibe …</div>
          <div className="text-sm text-foreground/70">
            {state.attempt > 1 ? `Versuch ${state.attempt} von ${ATTEMPTS}. ` : ""}Bitte keine Pfeile in der Scheibe lassen und nicht vor der Kamera stehen.
          </div>
        </div>
      )}

      {state.kind === "found" && (
        <div className="rounded-lg bg-panel p-3 text-sm leading-snug">
          <div className="mb-2 text-base font-semibold">Scheibe gefunden</div>
          <ul className="mb-2 grid grid-cols-1 gap-1">
            {state.result.checks.map((c) => (
              <li key={c.label} className="flex gap-2">
                <span className={c.ok ? "text-accent" : "text-warn"}>{c.ok ? "✓" : "!"}</span>
                <span>
                  <b>{c.label}:</b> {c.text}
                </span>
              </li>
            ))}
          </ul>
          <div>
            Liegen die grünen Linien auf den Drähten und steht die <b>20 oben an der 20</b>? Dann auf „Passt“ tippen. Stehen die Zahlen falsch, mit den
            Pfeil-Knöpfen drehen.
          </div>
        </div>
      )}

      {state.kind === "notfound" && (
        <div className="rounded-lg bg-panel p-3 text-sm leading-snug">
          <div className="mb-1 text-base font-semibold text-bad">Scheibe nicht gefunden</div>
          {state.blank ? (
            <p>Die Kamera liefert kein Bild (alles einfarbig). Seite neu laden und den Kamera-Zugriff erlauben.</p>
          ) : state.dark ? (
            <p>Das Bild ist zu dunkel. Bitte das Licht an der Scheibe einschalten und nochmal suchen.</p>
          ) : (
            <ul className="list-disc pl-5">
              <li>Ist die ganze Scheibe im Bild, inklusive Doppelring?</li>
              <li>Pfeile aus der Scheibe ziehen und aus dem Bild gehen.</li>
              <li>Gleichmäßiges Licht hilft, Gegenlicht stört.</li>
            </ul>
          )}
        </div>
      )}

      {frame && <Preview frame={frame} points={points} />}

      <div className="flex flex-wrap gap-2">
        {state.kind === "found" && points && (
          <>
            <button className="rounded-lg bg-accent px-5 py-3 text-lg font-semibold text-black" onClick={() => onAccept(points, state.frame)}>
              Passt – los geht&apos;s
            </button>
            <button className="rounded-lg bg-panel px-4 py-3" aria-label="Zahlen nach links drehen" onClick={() => setTurn((t) => (t + 1) % 10)}>
              ↺ Zahlen drehen
            </button>
            <button className="rounded-lg bg-panel px-4 py-3" aria-label="Zahlen nach rechts drehen" onClick={() => setTurn((t) => (t + 9) % 10)}>
              Zahlen drehen ↻
            </button>
          </>
        )}
        {state.kind !== "searching" && (
          <button className="rounded-lg bg-panel px-4 py-3" onClick={() => void search()}>
            Nochmal suchen
          </button>
        )}
        {state.kind !== "searching" && frame && (
          <button className="rounded-lg bg-panel px-4 py-3" onClick={() => onManual(frame, points)}>
            Von Hand einstellen
          </button>
        )}
        {onCancel && (
          <button className="rounded-lg bg-panel px-4 py-3" onClick={onCancel}>
            Abbrechen
          </button>
        )}
      </div>
    </div>
  );
}

function Preview({ frame, points }: { frame: RGBAImage; points: Point[] | null }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [cssWidth, setCssWidth] = useState(360);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setCssWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const source = useMemo(() => {
    const c = document.createElement("canvas");
    c.width = frame.width;
    c.height = frame.height;
    c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(frame.data), frame.width, frame.height), 0, 0);
    return c;
  }, [frame]);

  const scale = cssWidth / frame.width;
  const cssHeight = frame.height * scale;

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(cssWidth * dpr);
    cv.height = Math.round(cssHeight * dpr);
    const ctx = cv.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.drawImage(source, 0, 0, cssWidth, cssHeight);
    if (points) {
      const cal = calibrate(points, frame.width, frame.height);
      if (!validateCalibration(cal)) {
        const toScreen: Mat3 = mul3([scale, 0, 0, 0, scale, 0, 0, 0, 1], cal.boardToImage);
        drawBoardWires(ctx, toScreen);
      }
    }
  }, [source, points, cssWidth, cssHeight, scale, frame]);

  return (
    <div ref={wrapRef} className="w-full">
      <canvas ref={canvasRef} className="rounded-lg" style={{ width: cssWidth, height: cssHeight }} />
    </div>
  );
}
