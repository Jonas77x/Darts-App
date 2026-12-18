"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { makeScore, MISS, scoreAt, type Multiplier, type Point, type Score } from "@/vision/board";
import { boardToCanonical, pxPerMm, type CanonicalView } from "@/vision/calibration";
import type { RGBAImage } from "@/vision/image";
import { drawMarker } from "@/lib/overlay";

type Props = {
  title: string;
  image: RGBAImage | null;
  view: CanonicalView;
  tip: Point | null;
  others: Point[];
  onSave: (tip: Point | null, score: Score) => void;
  onDelete?: () => void;
  onClose: () => void;
};

const NEAR_MM = 150;
const DRAG_GAIN = 0.5;

export default function CorrectionDialog({ title, image, view, tip: initialTip, others, onSave, onDelete, onClose }: Props) {
  const [tip, setTip] = useState<Point | null>(initialTip);
  const [manualScore, setManualScore] = useState<Score | null>(null);
  const [near, setNear] = useState(initialTip !== null);
  const [mode, setMode] = useState<"image" | "keypad">(image ? "image" : "keypad");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size] = useState(() => (typeof window === "undefined" ? 340 : Math.min(440, window.innerWidth - 32)));
  const drag = useRef<{ startX: number; startY: number; orig: Point } | null>(null);
  const [centre, setCentre] = useState<Point>(initialTip ?? { x: 0, y: 0 });

  const source = useMemo(() => {
    if (!image) return null;
    const c = document.createElement("canvas");
    c.width = image.width;
    c.height = image.height;
    c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0);
    return c;
  }, [image]);

  const windowMm = near ? NEAR_MM : 2 * view.radiusMm;
  const viewCentre = near ? centre : { x: 0, y: 0 };
  const k = size / windowMm; // css px per mm

  const boardToScreen = (p: Point): Point => ({ x: (p.x - viewCentre.x) * k + size / 2, y: -(p.y - viewCentre.y) * k + size / 2 });
  const screenToBoard = (s: Point): Point => ({ x: (s.x - size / 2) / k + viewCentre.x, y: -(s.y - size / 2) / k + viewCentre.y });

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || !source) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = size * dpr;
    cv.height = size * dpr;
    const ctx = cv.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, size, size);
    const ppm = pxPerMm(view);
    const c = boardToCanonical(view, viewCentre);
    const srcSize = windowMm * ppm;
    ctx.drawImage(source, c.x - srcSize / 2, c.y - srcSize / 2, srcSize, srcSize, 0, 0, size, size);
    for (const o of others) drawMarker(ctx, boardToScreen(o), "rgba(255,255,255,0.7)", undefined, 5);
    if (tip) drawMarker(ctx, boardToScreen(tip), "#22c55e", scoreAt(tip).label, 8);
  });

  const onPointerDown = (e: React.PointerEvent) => {
    (e.target as Element).setPointerCapture(e.pointerId);
    const r = canvasRef.current!.getBoundingClientRect();
    const s = { x: e.clientX - r.left, y: e.clientY - r.top };
    let start = tip;
    if (!tip || Math.hypot(boardToScreen(tip).x - s.x, boardToScreen(tip).y - s.y) > 36) {
      start = screenToBoard(s);
      setTip(start);
      setManualScore(null);
    }
    drag.current = { startX: e.clientX, startY: e.clientY, orig: start! };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = ((e.clientX - d.startX) / k) * DRAG_GAIN;
    const dy = ((e.clientY - d.startY) / k) * DRAG_GAIN;
    setTip({ x: d.orig.x + dx, y: d.orig.y - dy });
  };
  const onPointerUp = () => {
    drag.current = null;
  };

  const score = manualScore ?? (tip ? scoreAt(tip) : null);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center" onClick={onClose}>
      <div className="max-h-[100dvh] w-full max-w-[480px] overflow-y-auto rounded-t-2xl bg-background p-4 pb-8 sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-lg font-bold">{title}</h2>
          <div className="text-2xl font-black tabular-nums">{score ? score.label : "–"}</div>
        </div>
        <div className="mb-3 flex gap-2 text-sm">
          <button className={`rounded-md px-3 py-1.5 ${mode === "image" ? "bg-accent text-black" : "bg-panel"}`} onClick={() => setMode("image")} disabled={!image}>
            Im Bild zeigen
          </button>
          <button className={`rounded-md px-3 py-1.5 ${mode === "keypad" ? "bg-accent text-black" : "bg-panel"}`} onClick={() => setMode("keypad")}>
            Feld eintippen
          </button>
        </div>
        {mode === "image" && image ? (
          <>
            <p className="mb-2 text-sm text-foreground/70">Tippe dorthin, wo die Spitze in der Scheibe steckt. Zum Feinjustieren ziehen.</p>
            <canvas
              ref={canvasRef}
              style={{ width: size, height: size, touchAction: "none" }}
              className="mx-auto rounded-lg"
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
            />
            <div className="mt-2 flex gap-2 text-sm">
              <button className="rounded-md bg-panel px-3 py-1.5" onClick={() => { setNear(!near); if (tip) setCentre(tip); }}>
                {near ? "Ganze Scheibe" : "Heranzoomen"}
              </button>
            </div>
          </>
        ) : (
          <Keypad
            onPick={(s) => {
              setManualScore(s);
              setTip(null);
            }}
            current={manualScore}
          />
        )}
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button className="rounded-lg bg-accent px-4 py-3 font-semibold text-black disabled:opacity-40" disabled={!score} onClick={() => score && onSave(manualScore ? null : tip, score)}>
            Übernehmen
          </button>
          <button className="rounded-lg bg-panel px-4 py-3" onClick={() => onSave(null, MISS)}>
            Daneben (0)
          </button>
          {onDelete && (
            <button className="rounded-lg bg-panel px-4 py-3 text-bad" onClick={onDelete}>
              Kein Dart – löschen
            </button>
          )}
          <button className="rounded-lg bg-panel px-4 py-3" onClick={onClose}>
            Abbrechen
          </button>
        </div>
      </div>
    </div>
  );
}

function Keypad({ onPick, current }: { onPick: (s: Score) => void; current: Score | null }) {
  const [mult, setMult] = useState<Multiplier>(1);
  return (
    <div>
      <div className="mb-2 grid grid-cols-3 gap-2">
        {([1, 2, 3] as Multiplier[]).map((m) => (
          <button key={m} className={`rounded-md py-2 font-semibold ${mult === m ? "bg-accent text-black" : "bg-panel"}`} onClick={() => setMult(m)}>
            {m === 1 ? "Single" : m === 2 ? "Double" : "Triple"}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-5 gap-1.5">
        {Array.from({ length: 20 }, (_, i) => i + 1).map((n) => {
          const s = makeScore(n, mult);
          return (
            <button key={n} className={`rounded-md py-2.5 tabular-nums ${current?.label === s.label ? "bg-accent text-black" : "bg-panel"}`} onClick={() => onPick(s)}>
              {n}
            </button>
          );
        })}
        <button className={`col-span-2 rounded-md py-2.5 ${current?.label === "25" ? "bg-accent text-black" : "bg-panel"}`} onClick={() => onPick(makeScore(25, 1))}>
          25
        </button>
        <button className={`col-span-2 rounded-md py-2.5 ${current?.label === "Bull" ? "bg-accent text-black" : "bg-panel"}`} onClick={() => onPick(makeScore(25, 2))}>
          Bull
        </button>
        <button className="rounded-md bg-panel py-2.5" onClick={() => onPick(MISS)}>
          0
        </button>
      </div>
    </div>
  );
}

