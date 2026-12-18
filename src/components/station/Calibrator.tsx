"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CALIBRATION_LABELS, type Point } from "@/vision/board";
import { calibrate, validateCalibration } from "@/vision/calibration";
import { mul3, type Mat3 } from "@/vision/homography";
import type { RGBAImage } from "@/vision/image";
import { drawBoardWires, drawMarker } from "@/lib/overlay";

type Props = {
  frame: RGBAImage;
  initial?: Point[] | null;
  onDone: (points: Point[]) => void;
  onCancel?: () => void;
  onRetake?: () => void;
};

const COLORS = ["#22d3ee", "#f472b6", "#facc15", "#a3e635"];
/** Finger movement is scaled down while dragging, for precise placement. */
const DRAG_GAIN = 0.35;

export default function Calibrator({ frame, initial, onDone, onCancel, onRetake }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const loupeRef = useRef<HTMLCanvasElement>(null);
  const [points, setPoints] = useState<Point[]>(() => (initial && initial.length === 4 ? initial : []));
  const [dragging, setDragging] = useState<number | null>(null);
  const [cssWidth, setCssWidth] = useState(360);
  const drag = useRef<{ idx: number; startX: number; startY: number; orig: Point } | null>(null);

  const source = useMemo(() => {
    const c = document.createElement("canvas");
    c.width = frame.width;
    c.height = frame.height;
    c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(frame.data), frame.width, frame.height), 0, 0);
    return c;
  }, [frame]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setCssWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const scale = cssWidth / frame.width;
  const cssHeight = frame.height * scale;

  const cal = useMemo(() => (points.length === 4 ? calibrate(points, frame.width, frame.height) : null), [points, frame]);
  const problem = cal ? validateCalibration(cal) : null;

  const draw = useCallback(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(cssWidth * dpr);
    cv.height = Math.round(cssHeight * dpr);
    const ctx = cv.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.drawImage(source, 0, 0, cssWidth, cssHeight);
    if (cal && !problem) {
      const toScreen: Mat3 = mul3([scale, 0, 0, 0, scale, 0, 0, 0, 1], cal.boardToImage);
      drawBoardWires(ctx, toScreen);
    }
    points.forEach((p, i) => drawMarker(ctx, { x: p.x * scale, y: p.y * scale }, COLORS[i], String(i + 1)));

    // loupe
    const lc = loupeRef.current;
    if (lc && dragging !== null) {
      const p = points[dragging];
      const size = 140;
      lc.width = size * dpr;
      lc.height = size * dpr;
      const lctx = lc.getContext("2d")!;
      lctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const zoom = 5 * scale;
      const srcSize = size / zoom;
      lctx.imageSmoothingEnabled = true;
      lctx.drawImage(source, p.x - srcSize / 2, p.y - srcSize / 2, srcSize, srcSize, 0, 0, size, size);
      if (cal && !problem) {
        const toLoupe: Mat3 = mul3([zoom, 0, size / 2 - p.x * zoom, 0, zoom, size / 2 - p.y * zoom, 0, 0, 1], cal.boardToImage);
        drawBoardWires(lctx, toLoupe, "rgba(0,255,140,0.6)", 1, false);
      }
      lctx.strokeStyle = COLORS[dragging];
      lctx.lineWidth = 1.5;
      lctx.beginPath();
      lctx.moveTo(size / 2, 0);
      lctx.lineTo(size / 2, size);
      lctx.moveTo(0, size / 2);
      lctx.lineTo(size, size / 2);
      lctx.stroke();
    }
  }, [cssWidth, cssHeight, source, cal, problem, scale, points, dragging]);

  useEffect(() => {
    draw();
  }, [draw]);

  const toImage = (e: React.PointerEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    e.preventDefault();
    (e.target as Element).setPointerCapture(e.pointerId);
    const p = toImage(e);
    // nearest existing point within 40 css px?
    let best = -1, bestD = 40 / scale;
    points.forEach((q, i) => {
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    if (best === -1 && points.length < 4) {
      const next = [...points, p];
      setPoints(next);
      best = next.length - 1;
      drag.current = { idx: best, startX: e.clientX, startY: e.clientY, orig: p };
    } else if (best >= 0) {
      drag.current = { idx: best, startX: e.clientX, startY: e.clientY, orig: points[best] };
    } else {
      return;
    }
    setDragging(best);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = ((e.clientX - d.startX) / scale) * DRAG_GAIN;
    const dy = ((e.clientY - d.startY) / scale) * DRAG_GAIN;
    setPoints((pts) => pts.map((q, i) => (i === d.idx ? { x: d.orig.x + dx, y: d.orig.y + dy } : q)));
  };

  const onPointerUp = () => {
    drag.current = null;
    setDragging(null);
  };

  const step = points.length;

  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-lg bg-panel p-3 text-sm leading-snug">
        {step < 4 ? (
          <>
            <b>Punkt {step + 1} von 4:</b> Tippe auf die Stelle <b>{CALIBRATION_LABELS[step]}</b>, genau wo der Draht den{" "}
            <b>äußeren Rand des Doppelrings</b> trifft.
          </>
        ) : problem ? (
          <span className="text-bad">{problem}</span>
        ) : (
          <>Passen die grünen Linien auf die Drähte der Scheibe? Punkte zum Feinjustieren antippen und ziehen (bewegt sich langsamer als der Finger).</>
        )}
      </div>
      <div ref={wrapRef} className="relative w-full select-none" style={{ touchAction: "none" }}>
        <canvas
          ref={canvasRef}
          style={{ width: cssWidth, height: cssHeight }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        />
        {dragging !== null && (
          <canvas
            ref={loupeRef}
            className="pointer-events-none absolute rounded-full border-2 border-white shadow-lg"
            style={{ width: 140, height: 140, top: 8, left: points[dragging].x * scale < cssWidth / 2 ? cssWidth - 148 : 8 }}
          />
        )}
      </div>
      <BoardHint step={Math.min(step, 3)} />
      <div className="flex flex-wrap gap-2">
        <button className="rounded-lg bg-accent px-4 py-3 font-semibold text-black disabled:opacity-40" disabled={!cal || !!problem} onClick={() => onDone(points)}>
          Kalibrierung speichern
        </button>
        <button className="rounded-lg bg-panel px-4 py-3" onClick={() => setPoints([])}>
          Neu setzen
        </button>
        {points.length > 0 && points.length < 4 && (
          <button className="rounded-lg bg-panel px-4 py-3" onClick={() => setPoints(points.slice(0, -1))}>
            Letzten Punkt löschen
          </button>
        )}
        {onRetake && (
          <button className="rounded-lg bg-panel px-4 py-3" onClick={onRetake}>
            Neues Foto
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

/** Small board sketch that shows where the next calibration point is. */
function BoardHint({ step }: { step: number }) {
  const angles = [99, 279, 189, 9];
  const segs = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
  const R = 70;
  return (
    <div className="flex items-center gap-3 text-xs text-foreground/70">
      <svg viewBox="-100 -100 200 200" width={96} height={96}>
        <circle r={R} fill="#222" stroke="#999" />
        <circle r={R * 0.95} fill="none" stroke="#c33" strokeWidth={R * 0.05} />
        <circle r={R * 0.6} fill="none" stroke="#3a3" strokeWidth={R * 0.05} />
        {segs.map((n, i) => {
          const a = ((90 - 18 * i) * Math.PI) / 180;
          return (
            <text key={n} x={(R + 14) * Math.cos(a)} y={-(R + 14) * Math.sin(a)} fontSize={11} fill="#ddd" textAnchor="middle" dominantBaseline="middle">
              {n}
            </text>
          );
        })}
        {angles.map((deg, i) => {
          const a = (deg * Math.PI) / 180;
          return <circle key={i} cx={R * Math.cos(a)} cy={-R * Math.sin(a)} r={i === step ? 8 : 4} fill={COLORS[i]} stroke="black" />;
        })}
      </svg>
      <div>Die 4 Punkte liegen auf dem äußeren Rand des Doppelrings, jeweils an einem Draht. Reihenfolge: oben, unten, links, rechts.</div>
    </div>
  );
}
