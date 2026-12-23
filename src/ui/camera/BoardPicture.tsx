"use client";

import { useEffect, useRef } from "react";
import { calibrationBoardPoints, polar, RADII, type Point } from "@/vision/board";
import { calibrate, validateCalibration } from "@/vision/calibration";
import { applyH, computeHomography, invert3, mul3, type Mat3 } from "@/vision/homography";
import { detector, GLOW_MS, type DetectorState } from "@/lib/detector";
import { drawBoardWires } from "@/lib/overlay";

/** The picture turns from what the camera sees into the board seen from the front. */
const TURN_MS = 650;
/** While playing the picture only follows a phone that sags or was knocked: a few times a second is enough. */
const FOLLOW_MS = 400;
/** Room (px) around the board for the ring of the three darts. */
const RING = 14;
const PLATE = "#1c1f26";
const GREEN = "#34e07a";

const matrix3d = (h: Mat3) => `matrix3d(${[h[0], h[3], 0, h[6], h[1], h[4], 0, h[7], 0, 0, 1, 0, h[2], h[5], 0, h[8]].map((v) => (v / h[8]).toPrecision(9)).join(",")})`;
/**
 * The part of the picture that lies in the box, in picture pixels. The box cuts
 * it off anyway, but not every Safari does that for a video turned in space, and
 * the straightened picture is large enough to cover the menu.
 */
function visible(toScreen: Mat3, w: number, h: number): string {
  const back = invert3(toScreen);
  const box = [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: h },
    { x: 0, y: h },
  ];
  // a corner beyond the horizon of the picture has no place in it
  const side = box.map((p) => Math.sign(back[6] * p.x + back[7] * p.y + back[8]));
  if (side.some((s) => s !== side[0])) return "none";
  return `polygon(${box.map((p) => applyH(back, p)).map((p) => `${p.x.toFixed(1)}px ${p.y.toFixed(1)}px`).join(", ")})`;
}
const ease = (t: number) => 1 - (1 - t) ** 3;

/** One entry per dart of the visit: the colour of its part of the ring. */
export type Ring = [string, string, string];

/**
 * The camera picture in a game. While the station looks for the board it shows
 * all the camera sees. Once found, the board lights up green, turns to the
 * front and stays there as a round disc, however the phone stands: the picture
 * is only straightened for the eye, the station still reads the camera itself.
 * Around it a ring in three parts fills with the darts.
 */
export function BoardPicture({ state, ring }: { state: DetectorState; ring: Ring }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const glowAt = useRef(-Infinity);
  const turnAt = useRef(-Infinity);
  const wasSearching = useRef(false);
  const { phase, cal, setupPoints, current, ready } = state;
  const [r1, r2, r3] = ring;

  useEffect(() => {
    const back = detector().showVideo(hostRef.current!, "cam-video");
    const video = detector().video;
    return () => {
      video.removeAttribute("style");
      back();
    };
  }, []);

  useEffect(() => {
    if (ready) glowAt.current = performance.now();
  }, [ready]);

  useEffect(() => {
    if (phase === "live" && wasSearching.current) turnAt.current = performance.now();
    wasSearching.current = phase !== "live";
  }, [phase]);

  useEffect(() => {
    const host = hostRef.current!;
    const cv = overlayRef.current!;
    const video = detector().video;
    const found = phase === "auto" && setupPoints && video.videoWidth ? calibrate(setupPoints, video.videoWidth, video.videoHeight) : null;
    const search = found && !validateCalibration(found) ? found.boardToImage : null;
    const corners = calibrationBoardPoints();

    const draw = () => {
      const w = host.clientWidth;
      const h = host.clientHeight;
      const { videoWidth: vw, videoHeight: vh } = video;
      const dpr = window.devicePixelRatio || 1;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
        cv.width = Math.round(w * dpr);
        cv.height = Math.round(h * dpr);
      }
      const ctx = cv.getContext("2d")!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      if (!w || !h || !vw) return;

      // the whole picture, as large as it fits
      const s = Math.min(w / vw, h / vh);
      const whole: Mat3 = [s, 0, (w - vw * s) / 2, 0, s, (h - vh * s) / 2, 0, 0, 1];
      // the board from the front
      const radius = Math.min(w, h) / 2 - RING;
      const k = radius / RADII.board;
      const front: Mat3 = [k, 0, w / 2, 0, -k, h / 2, 0, 0, 1];

      const pipeline = phase === "live" ? detector().pipeline : null;
      const b2i = pipeline?.boardToImage ?? (phase === "live" ? cal?.boardToImage : null) ?? null;
      const t = b2i ? ease(Math.min(1, (performance.now() - turnAt.current) / TURN_MS)) : 0;
      let toScreen = whole;
      if (b2i) {
        const image = corners.map((c) => applyH(b2i, c));
        const to = corners.map((c, i) => {
          const a = applyH(whole, image[i]);
          const b = applyH(front, c);
          return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        });
        toScreen = computeHomography(image, to);
      }
      const css = matrix3d(toScreen);
      if (video.style.transform !== css) Object.assign(video.style, { width: `${vw}px`, height: `${vh}px`, transform: css, clipPath: visible(toScreen, w, h) });

      if (search) drawBoardWires(ctx, mul3(whole, search), "rgba(52,224,122,0.55)", 1.2, false);
      if (!b2i) return;
      const board = mul3(toScreen, b2i);
      // everything but the board disappears behind the plate
      const open = radius + (1 - t) * Math.hypot(w, h);
      ctx.beginPath();
      ctx.rect(0, 0, w, h);
      ctx.arc(w / 2, h / 2, open, 0, Math.PI * 2, true);
      ctx.fillStyle = PLATE;
      ctx.fill();
      const age = performance.now() - glowAt.current;
      if (age < GLOW_MS) drawGlow(ctx, board, { x: w / 2, y: h / 2 }, open, age / GLOW_MS);
      if (t === 1) drawRing(ctx, w / 2, h / 2, radius + RING / 2 + 1, age < GLOW_MS ? [GREEN, GREEN, GREEN] : [r1, r2, r3]);
      const font = getComputedStyle(host).fontFamily;
      pipeline?.tracker.visit.darts.forEach((d, i) => d.tip && drawHit(ctx, applyH(board, d.tip), i + 1, [r1, r2, r3][i] ?? "#fff", font));
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(host);
    let raf = 0;
    const move = () => {
      draw();
      if (performance.now() - Math.max(glowAt.current, turnAt.current) < GLOW_MS + 100) raf = requestAnimationFrame(move);
    };
    raf = requestAnimationFrame(move);
    const timer = window.setInterval(draw, FOLLOW_MS);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(raf);
      window.clearInterval(timer);
    };
  }, [phase, cal, setupPoints, current, ready, r1, r2, r3]);

  return (
    <div ref={hostRef} className="cam-picture">
      <canvas ref={overlayRef} className="pointer-events-none absolute inset-0 h-full w-full" />
    </div>
  );
}

/** The outer ring lights up and fades; the picture steps back for that moment. */
function drawGlow(ctx: CanvasRenderingContext2D, board: Mat3, centre: Point, open: number, t: number) {
  const a = Math.max(0, t < 0.15 ? t / 0.15 : t < 0.6 ? 1 : (1 - t) / 0.4);
  ctx.save();
  ctx.beginPath();
  ctx.arc(centre.x, centre.y, open, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(12, 14, 19, ${(0.6 * a).toFixed(3)})`;
  ctx.fill();
  ctx.globalAlpha = a;
  ctx.beginPath();
  for (let deg = 0; deg <= 360; deg += 4) {
    const p = applyH(board, polar(RADII.doubleOuter + 3, deg));
    if (deg === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  }
  ctx.closePath();
  // a wide soft line under a bright one: cheaper than a blur
  for (const [width, color] of [
    [20, "rgba(52,224,122,0.22)"],
    [11, "rgba(52,224,122,0.45)"],
    [5, GREEN],
  ] as const) {
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
  // which number the station takes for the top one: the colours alone look the same every 36 degrees
  const top = applyH(board, polar(RADII.doubleOuter + 14, 90));
  ctx.beginPath();
  ctx.arc(top.x, top.y, 19, 0, Math.PI * 2);
  ctx.fillStyle = GREEN;
  ctx.fill();
  ctx.fillStyle = "#0c2415";
  ctx.font = "800 20px -apple-system, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("20", top.x, top.y + 1);
  ctx.restore();
}

/** Three arcs around the board, clockwise from the top: one for each dart. */
function drawRing(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, colors: Ring) {
  ctx.save();
  ctx.lineWidth = 7;
  ctx.lineCap = "round";
  const gap = 9 / r;
  colors.forEach((color, i) => {
    const from = -Math.PI / 2 + (i * 2 * Math.PI) / 3;
    ctx.beginPath();
    ctx.arc(x, y, r, from + gap, from + (2 * Math.PI) / 3 - gap);
    ctx.strokeStyle = color;
    ctx.stroke();
  });
  ctx.restore();
}

function drawHit(ctx: CanvasRenderingContext2D, p: Point, n: number, color: string, font: string) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(p.x, p.y, 10, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = PLATE;
  ctx.stroke();
  ctx.fillStyle = PLATE;
  ctx.font = `800 13px ${font}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(n), p.x, p.y + 0.5);
  ctx.restore();
}
