import type { Point } from "./board";
import type { RGBAImage } from "./image";

/**
 * The tip model (training/tip_model.py): looks at a 128x128 window of the
 * top-down view before and after a throw and returns the exact entry point of
 * the new dart. This file is runtime-agnostic: the caller provides a function
 * that runs the ONNX model (onnxruntime-web in the browser, onnxruntime-node
 * in evaluations).
 */
export const TIP_CROP = 128;
const OUT = 64;
const STRIDE = 2;

export type RunModel = (input: Float32Array, dims: number[]) => Promise<Float32Array>;

export type TipPrediction = { tip: Point; confidence: number };

/** 9 channels: before RGB, after RGB, after - before; each in [-1, 1] (difference in [-2, 2]). */
export function buildTipInput(before: RGBAImage, after: RGBAImage, left: number, top: number): Float32Array {
  const n = TIP_CROP * TIP_CROP;
  const x = new Float32Array(9 * n);
  const w = after.width;
  const h = after.height;
  for (let v = 0; v < TIP_CROP; v++) {
    const yy = top + v;
    for (let u = 0; u < TIP_CROP; u++) {
      const xx = left + u;
      const k = v * TIP_CROP + u;
      let br = -1, bg = -1, bb = -1, ar = -1, ag = -1, ab = -1;
      if (xx >= 0 && yy >= 0 && xx < w && yy < h) {
        const o = (yy * w + xx) * 4;
        if (before.data[o + 3] !== 0) {
          br = before.data[o] / 127.5 - 1;
          bg = before.data[o + 1] / 127.5 - 1;
          bb = before.data[o + 2] / 127.5 - 1;
        }
        if (after.data[o + 3] !== 0) {
          ar = after.data[o] / 127.5 - 1;
          ag = after.data[o + 1] / 127.5 - 1;
          ab = after.data[o + 2] / 127.5 - 1;
        }
      }
      x[k] = br;
      x[n + k] = bg;
      x[2 * n + k] = bb;
      x[3 * n + k] = ar;
      x[4 * n + k] = ag;
      x[5 * n + k] = ab;
      x[6 * n + k] = ar - br;
      x[7 * n + k] = ag - bg;
      x[8 * n + k] = ab - bb;
    }
  }
  return x;
}

export function decodeTip(out: Float32Array): TipPrediction {
  const n = OUT * OUT;
  let best = 0;
  for (let i = 1; i < n; i++) if (out[i] > out[best]) best = i;
  const ci = best % OUT;
  const cj = (best / OUT) | 0;
  const conf = 1 / (1 + Math.exp(-out[best]));
  const x = (ci + out[n + best] + 0.5) * STRIDE;
  const y = (cj + out[2 * n + best] + 0.5) * STRIDE;
  return { tip: { x, y }, confidence: conf };
}

/**
 * Predict the tip near `around` (canonical px). Returns canonical px.
 */
export async function predictTip(run: RunModel, before: RGBAImage, after: RGBAImage, around: Point): Promise<TipPrediction> {
  const left = Math.round(around.x - TIP_CROP / 2);
  const top = Math.round(around.y - TIP_CROP / 2);
  const input = buildTipInput(before, after, left, top);
  const out = await run(input, [1, 9, TIP_CROP, TIP_CROP]);
  const p = decodeTip(out);
  // crop pixel centres: index u covers [u, u+1) in canonical px from `left`
  return { tip: { x: p.tip.x + left, y: p.tip.y + top }, confidence: p.confidence };
}
