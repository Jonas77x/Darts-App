import type { Point } from "./board";
import { dilate } from "./diff";
import type { RGBAImage } from "./image";

/**
 * The tip model (training/tip_model.py): looks at a window of the top-down
 * view before and after a throw and returns the exact entry point of the new
 * dart. This file is runtime-agnostic: the caller provides a function that
 * runs the ONNX model (onnxruntime-web in the browser, onnxruntime-node in
 * evaluations).
 */
export const TIP_CROP = 256;
const STRIDE = 2;
const OUT = TIP_CROP / STRIDE;

export type RunModel = (input: Float32Array, dims: number[]) => Promise<Float32Array>;

export type TipPrediction = { tip: Point; confidence: number };

/**
 * Colour value -> model input. The square root spreads the dark tones: a steel
 * point on a black field differs from it by only a few levels.
 */
const TONE = Float32Array.from({ length: 256 }, (_, v) => 2 * Math.sqrt(v / 255) - 1);

/** 9 channels: before RGB, after RGB, twice their difference. Outside the picture: black. */
export function buildTipInput(before: RGBAImage, after: RGBAImage, left: number, top: number): Float32Array {
  const n = TIP_CROP * TIP_CROP;
  const x = new Float32Array(9 * n).fill(-1, 0, 6 * n);
  const w = after.width;
  const h = after.height;
  for (let v = 0; v < TIP_CROP; v++) {
    const yy = top + v;
    if (yy < 0 || yy >= h) continue;
    for (let u = 0; u < TIP_CROP; u++) {
      const xx = left + u;
      if (xx < 0 || xx >= w) continue;
      const k = v * TIP_CROP + u;
      const o = (yy * w + xx) * 4;
      for (let c = 0; c < 3; c++) {
        const b = before.data[o + 3] !== 0 ? TONE[before.data[o + c]] : -1;
        const a = after.data[o + 3] !== 0 ? TONE[after.data[o + c]] : -1;
        x[c * n + k] = b;
        x[(3 + c) * n + k] = a;
        x[(6 + c) * n + k] = 2 * (a - b);
      }
    }
  }
  return x;
}

/** Strongest tip in the model's answer; `allowed` limits it to some cells (index in the 128x128 heatmap). */
export function decodeTip(out: Float32Array, allowed?: Uint8Array): TipPrediction | null {
  const n = OUT * OUT;
  let best = -1;
  for (let i = 0; i < n; i++) if ((!allowed || allowed[i]) && (best < 0 || out[i] > out[best])) best = i;
  if (best < 0) return null;
  const ci = best % OUT;
  const cj = (best / OUT) | 0;
  const conf = 1 / (1 + Math.exp(-out[best]));
  const x = (ci + out[n + best] + 0.5) * STRIDE;
  const y = (cj + out[2 * n + best] + 0.5) * STRIDE;
  return { tip: { x, y }, confidence: conf };
}

/** Where the changed pixels of a new dart lie, in canonical px. */
export type ChangedArea = { pixels: Int32Array; width: number };

/** The dart's point can be nearly invisible: look this far (px) around the changed pixels. */
const REACH = 24;

/**
 * Top left corner of the model's window: around the whole changed area, so a
 * wrong first guess (a shadow, the flight) does not matter. If the area is
 * too large, the window stays near the guess.
 */
export function tipWindow(around: Point, area?: ChangedArea): { left: number; top: number } {
  let cx = around.x, cy = around.y;
  if (area && area.pixels.length) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const i of area.pixels) {
      const x = i % area.width, y = (i / area.width) | 0;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    const half = TIP_CROP / 2 - REACH;
    const centre = (lo: number, hi: number, p: number) => (hi - lo <= 2 * half ? (lo + hi) / 2 : Math.min(hi - half, Math.max(lo + half, p)));
    cx = centre(x0, x1, around.x);
    cy = centre(y0, y1, around.y);
  }
  return { left: Math.round(cx - TIP_CROP / 2), top: Math.round(cy - TIP_CROP / 2) };
}

/** Heatmap cells within REACH of the changed area. */
function cellsNear(area: ChangedArea, left: number, top: number): Uint8Array {
  const m = new Uint8Array(OUT * OUT);
  for (const i of area.pixels) {
    const u = ((i % area.width) - left) >> 1, v = (((i / area.width) | 0) - top) >> 1;
    if (u >= 0 && v >= 0 && u < OUT && v < OUT) m[v * OUT + u] = 1;
  }
  return dilate(m, OUT, OUT, REACH / STRIDE);
}

/**
 * Predict the tip near `around` (canonical px), or anywhere near the changed
 * area if that is given. Returns canonical px.
 */
export async function predictTip(run: RunModel, before: RGBAImage, after: RGBAImage, around: Point, area?: ChangedArea): Promise<TipPrediction | null> {
  const { left, top } = tipWindow(around, area);
  const out = await run(buildTipInput(before, after, left, top), [1, 9, TIP_CROP, TIP_CROP]);
  const p = decodeTip(out, area && cellsNear(area, left, top));
  return p && { tip: { x: p.tip.x + left, y: p.tip.y + top }, confidence: p.confidence };
}
