"use client";

import { useEffect, useRef } from "react";
import { calibrate, validateCalibration } from "@/vision/calibration";
import { applyH, mul3, type Mat3 } from "@/vision/homography";
import { detector, type DetectorState } from "@/lib/detector";
import { drawBoardWires, drawMarker } from "@/lib/overlay";

/** The live camera picture with the board lines on it: while setting up (to aim the camera) and while playing. */
export function LivePicture({ state, videoClass, className = "" }: { state: DetectorState; videoClass: string; className?: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const { phase, cal, setupPoints, moving } = state;

  useEffect(() => detector().showVideo(hostRef.current!, videoClass), [videoClass]);

  useEffect(() => {
    const video = detector().video;
    const setupCal = phase === "auto" && setupPoints && video.videoWidth ? calibrate(setupPoints, video.videoWidth, video.videoHeight) : null;
    const lines = phase === "live" ? cal : setupCal && !validateCalibration(setupCal) ? setupCal : null;
    const cv = overlayRef.current;
    if (!cv) return;
    if (!lines) {
      cv.getContext("2d")?.clearRect(0, 0, cv.width, cv.height);
      return;
    }
    let raf = 0;
    const draw = () => {
      if (video.videoWidth) {
        const r = video.getBoundingClientRect();
        const dpr = window.devicePixelRatio || 1;
        if (cv.width !== Math.round(r.width * dpr) || cv.height !== Math.round(r.height * dpr)) {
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
        const pipeline = phase === "live" ? detector().pipeline : null;
        const b2i = pipeline ? pipeline.boardToImage : lines.boardToImage;
        const toScreen: Mat3 = mul3([s, 0, ox, 0, s, oy, 0, 0, 1], b2i);
        drawBoardWires(ctx, toScreen, phase === "auto" ? "rgba(0,255,140,0.9)" : "rgba(0,255,140,0.45)", phase === "auto" ? 1.5 : 1, phase === "auto");
        for (const d of pipeline?.tracker.visit.darts ?? []) {
          if (!d.tip) continue;
          const ip = applyH(b2i, d.tip);
          drawMarker(ctx, { x: ip.x * s + ox, y: ip.y * s + oy }, d.corrected ? "#38bdf8" : "#facc15", d.score.label, 6);
        }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [phase, cal, setupPoints]);

  return (
    <div ref={hostRef} className={`relative overflow-hidden rounded-xl bg-black ${className}`}>
      <canvas ref={overlayRef} className="pointer-events-none absolute inset-0 h-full w-full" />
      <div className={`absolute right-2 top-2 h-3 w-3 rounded-full ${moving ? "bg-warn" : "bg-accent"}`} title={moving ? "Bewegung" : "ruhig"} />
    </div>
  );
}
