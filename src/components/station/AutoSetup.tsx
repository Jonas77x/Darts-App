"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Point } from "@/vision/board";
import { autoCalibrate, MIN_QUALITY, rotatePoints, type AutoCalibResult } from "@/vision/autocalib";
import { computeHomography } from "@/vision/homography";
import { calibrationBoardPoints } from "@/vision/board";
import type { RGBAImage } from "@/vision/image";

type Props = {
  /** Takes a fresh still picture from the camera. */
  grab: () => RGBAImage;
  onAccept: (points: Point[], frame: RGBAImage) => void;
  /** Opens the manual 4-point screen, pre-filled with the automatic result if there is one. */
  onManual: (frame: RGBAImage, points: Point[] | null) => void;
  onCancel?: () => void;
  /** The board as currently found (null while not found), for the live camera picture. */
  onPoints?: (points: Point[] | null) => void;
};

type State =
  | { kind: "searching"; attempt: number }
  | { kind: "found"; frame: RGBAImage; result: AutoCalibResult }
  | { kind: "notfound"; frame: RGBAImage; dark: boolean; blank: boolean };

/** Pause between two searches: the live picture stays smooth, the lines follow the camera. */
const SEARCH_PAUSE_MS = 700;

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
 * Finds the board on its own, again and again while the player sees the live
 * camera picture: the green lines follow when the phone is moved, so the
 * camera can be aimed with the picture check (light, distance, angle) in
 * view. The player only confirms.
 */
export default function AutoSetup({ grab, onAccept, onManual, onCancel, onPoints }: Props) {
  const [state, setState] = useState<State>({ kind: "searching", attempt: 1 });
  const [turn, setTurn] = useState(0);
  const [paused, setPaused] = useState(false);
  const run = useRef(0);

  const search = useCallback(async () => {
    const id = ++run.current;
    setPaused(false);
    let misses = 0;
    await wait(300); // let the camera settle / the screen update
    for (let attempt = 1; id === run.current; attempt++) {
      let frame: RGBAImage, res: AutoCalibResult | null;
      try {
        frame = grab();
        res = autoCalibrate(frame);
      } catch {
        // no picture right now (the camera is restarting): try again shortly
        await wait(SEARCH_PAUSE_MS);
        continue;
      }
      if (id !== run.current) return;
      if (res && res.quality >= MIN_QUALITY) {
        misses = 0;
        setState({ kind: "found", frame, result: res });
      } else if (++misses >= 2 || attempt <= 2) {
        // keep the last result through a single miss (someone walked by)
        setState((s) => (s.kind === "found" && misses < 2 ? s : { kind: "notfound", frame, dark: averageBrightness(frame) < 40, blank: spread(frame) < 12 }));
      }
      await wait(SEARCH_PAUSE_MS);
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

  useEffect(() => {
    onPoints?.(points);
  }, [points, onPoints]);
  useEffect(() => () => onPoints?.(null), [onPoints]);

  /** Stop following the camera (e.g. to turn the numbers in peace). */
  const hold = () => {
    run.current++;
    setPaused(true);
  };

  return (
    <div className="flex flex-col gap-3">
      {state.kind === "searching" && (
        <div className="rounded-lg bg-panel p-4">
          <div className="text-lg font-semibold">Suche die Scheibe …</div>
          <div className="text-sm text-foreground/70">Bitte keine Pfeile in der Scheibe lassen und nicht vor der Kamera stehen.</div>
        </div>
      )}

      {state.kind === "found" && (
        <div className="rounded-lg bg-panel p-3 text-sm leading-snug">
          <div className="mb-2 text-base font-semibold">
            Scheibe gefunden{" "}
            <span className="text-xs font-normal text-foreground/60">{paused ? "(angehalten)" : "– die Linien folgen der Kamera"}</span>
          </div>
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
            Richte das Handy jetzt in Ruhe aus, bis oben alles grün ist. Liegen die grünen Linien auf den Drähten und steht die <b>20 oben an der 20</b>? Dann
            auf „Passt“ tippen. Stehen die Zahlen falsch, mit den Pfeil-Knöpfen drehen.
          </div>
        </div>
      )}

      {state.kind === "notfound" && (
        <div className="rounded-lg bg-panel p-3 text-sm leading-snug">
          <div className="mb-1 text-base font-semibold text-bad">
            Scheibe noch nicht gefunden <span className="text-xs font-normal text-foreground/60">– ich suche weiter, richte die Kamera aus</span>
          </div>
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


      <div className="flex flex-wrap gap-2">
        {state.kind === "found" && points && (
          <>
            <button className="rounded-lg bg-accent px-5 py-3 text-lg font-semibold text-black" onClick={() => onAccept(points, state.frame)}>
              Passt – los geht&apos;s
            </button>
            <button
              className="rounded-lg bg-panel px-4 py-3"
              aria-label="Zahlen nach links drehen"
              onClick={() => {
                hold();
                setTurn((t) => (t + 1) % 10);
              }}
            >
              ↺ Zahlen drehen
            </button>
            <button
              className="rounded-lg bg-panel px-4 py-3"
              aria-label="Zahlen nach rechts drehen"
              onClick={() => {
                hold();
                setTurn((t) => (t + 9) % 10);
              }}
            >
              Zahlen drehen ↻
            </button>
          </>
        )}
        {paused && (
          <button
            className="rounded-lg bg-panel px-4 py-3"
            onClick={() => {
              setTurn(0);
              void search();
            }}
          >
            Weiter suchen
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
