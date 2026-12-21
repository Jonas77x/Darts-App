import { describe, expect, it } from "vitest";
import { MotionGate } from "../motion";
import type { RGBAImage } from "../image";

const S = 128;

/** Value of the board-like pattern at a point (black/white segments, wires, a ring wire). */
function pattern(dx: number, dy: number): number {
  const a = (Math.atan2(dy, dx) / (2 * Math.PI) + 1) * 20;
  const frac = a - Math.floor(a);
  if (Math.abs(Math.hypot(dx, dy) - 40) < 0.6) return 200; // ring wire
  if (frac < 0.06 || frac > 0.94) return 160; // wire
  return Math.floor(a) % 2 ? 30 : 220;
}

/** The pattern as a camera sees it (smooth edges), shifted by (sx, sy) px, plus noise. */
function picture(sx: number, sy: number, noise: number, seed: number, dart = false): RGBAImage {
  let r = seed;
  const rnd = () => ((r = (r * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) - 0.5;
  const data = new Uint8ClampedArray(S * S * 4);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      let v = 0;
      for (let k = 0; k < 16; k++) v += pattern(x + ((k % 4) + 0.5) / 4 - S / 2 - sx, y + ((k >> 2) + 0.5) / 4 - S / 2 - sy) / 16;
      if (dart && x >= 70 && x <= 90 && Math.abs(y - 50) <= 1) v = 255;
      v += noise * rnd() * 2;
      const o = (y * S + x) * 4;
      data[o] = data[o + 1] = data[o + 2] = v;
      data[o + 3] = 255;
    }
  return { width: S, height: S, data };
}

describe("motion gate", () => {
  it("settles although the camera shakes a little all the time", () => {
    const gate = new MotionGate({ centre: { x: S / 2, y: S / 2 }, radius: S / 2 });
    let settles = 0;
    for (let i = 0; i < 60; i++) {
      const st = gate.push(picture(Math.sin(i * 2.1) * 0.5, Math.cos(i * 1.7) * 0.5, 3, i + 1));
      if (st.settled) settles++;
    }
    expect(settles).toBeGreaterThan(0);
  });

  it("still sees a new dart arriving", () => {
    const gate = new MotionGate({ centre: { x: S / 2, y: S / 2 }, radius: S / 2 });
    for (let i = 0; i < 10; i++) gate.push(picture(0, 0, 2, i + 1));
    const st = gate.push(picture(0, 0, 2, 99, true));
    expect(st.moving).toBe(true);
  });

  it("never stays blind: settles after a while even if small changes never stop", () => {
    const gate = new MotionGate({ centre: { x: S / 2, y: S / 2 }, radius: S / 2, maxWaitFrames: 30 });
    let settled = false;
    for (let i = 0; i < 40 && !settled; i++) {
      const img = picture(0, 0, 2, i + 1);
      // a small blinking spot (like a flickering lamp reflection)
      for (let y = 20; y < 26; y++) for (let x = 60; x < 66; x++) img.data[(y * S + x) * 4] = img.data[(y * S + x) * 4 + 1] = img.data[(y * S + x) * 4 + 2] = i % 2 ? 255 : 0;
      settled = gate.push(img).settled;
    }
    expect(settled).toBe(true);
  });
});
