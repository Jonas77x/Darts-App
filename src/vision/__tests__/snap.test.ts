import { readFileSync } from "node:fs";
import path from "node:path";
import jpeg from "jpeg-js";
import { describe, expect, it } from "vitest";
import { calibrate, canonicalToImageH, DEFAULT_VIEW, pxPerMm } from "../calibration";
import { applyH, mul3, type Mat3 } from "../homography";
import { warpPerspective, type RGBAImage } from "../image";
import { StationPipeline } from "../pipeline";
import { refineBoard, snapToBoard } from "../snap";

const dir = path.join(import.meta.dirname, "fixtures", "seq000");
const seq = JSON.parse(readFileSync(path.join(dir, "sequence.json"), "utf8"));
const points = seq.calibration.map(([x, y]: number[]) => ({ x, y }));
const cal = calibrate(points, seq.width, seq.height);
const frame = (i: number): RGBAImage => {
  const raw = jpeg.decode(readFileSync(path.join(dir, seq.frames[i].file)), { useTArray: true });
  return { width: raw.width, height: raw.height, data: raw.data };
};
const threeDarts = seq.frames.findIndex((f: { darts: number }) => f.darts === 3);

/** A view that misses the board by a few mm: moved, turned and tilted. */
const off: Mat3 = mul3([1, 0, 3.5, 0, 1, -2.5, 0, 0, 1], [1.004, 0.008, -4, -0.008, 0.997, 3, 0.000006, -0.000004, 1]);

/** Largest distance (mm) between where two views see points of the board. */
function apart(A: Mat3, B: Mat3): number {
  let worst = 0;
  for (let a = 0; a < 360; a += 15)
    for (const r of [0, 60, 103, 166]) {
      const p = { x: 360 + r * pxPerMm(DEFAULT_VIEW) * Math.cos((a * Math.PI) / 180), y: 360 + r * pxPerMm(DEFAULT_VIEW) * Math.sin((a * Math.PI) / 180) };
      const q = applyH(A, p), t = applyH(B, p);
      worst = Math.max(worst, Math.hypot(q.x - t.x, q.y - t.y));
    }
  return worst;
}
const scale = apart(canonicalToImageH(cal, DEFAULT_VIEW), mul3(canonicalToImageH(cal, DEFAULT_VIEW), [1, 0, 1, 0, 1, 0, 0, 0, 1])) * pxPerMm(DEFAULT_VIEW);

describe("pulling the view exactly onto the board", () => {
  const H = canonicalToImageH(cal, DEFAULT_VIEW);

  for (const [name, i] of [["the empty board", 0], ["three darts in the board", threeDarts]] as const) {
    it(`finds the rings and wires again with ${name}`, () => {
      const wrong = mul3(H, off);
      expect(apart(wrong, H) / scale).toBeGreaterThan(2);
      const s = snapToBoard(frame(i), DEFAULT_VIEW, wrong);
      expect(s.ok).toBe(true);
      expect(s.rest).toBeLessThan(0.5);
      expect(apart(mul3(wrong, s.H), H) / scale).toBeLessThan(0.6);
    });
  }

  it("works on a top-down picture too", () => {
    const top = warpPerspective(frame(0), mul3(H, off), 720, 720);
    const s = snapToBoard(top, DEFAULT_VIEW);
    expect(s.ok).toBe(true);
    expect(apart(mul3(mul3(H, off), s.H), H) / scale).toBeLessThan(0.6);
  });

  it("says so when there is no board", () => {
    const data = new Uint8ClampedArray(720 * 720 * 4);
    for (let i = 0; i < data.length; i++) data[i] = i % 4 === 3 ? 255 : (i * 7919) % 97;
    expect(snapToBoard({ width: 720, height: 720, data }, DEFAULT_VIEW).ok).toBe(false);
  });

  it("makes a roughly found position exact, and rejects a wrong one", () => {
    const moved = (d: number) => points.map((p: { x: number; y: number }, i: number) => ({ x: p.x + [d, -d, d, -d][i], y: p.y + [-d, d, d, -d][i] }));
    const near = refineBoard(frame(0), moved(4));
    expect(near.ok).toBe(true);
    near.points.forEach((p, i) => expect(Math.hypot(p.x - points[i].x, p.y - points[i].y)).toBeLessThan(1.5));
    const wrong = refineBoard(frame(0), points.map((p: { x: number; y: number }) => ({ x: p.x + 90, y: p.y })));
    expect(wrong.ok).toBe(false);
  });

  it("the station starts with the lines on the wires although the board was found only roughly", () => {
    // the found position is about 2 mm off, as it happens with real boards
    const rough = calibrate(points.map((p: { x: number; y: number }, i: number) => ({ x: p.x + [4, -3, 3, -4][i], y: p.y + [-3, 4, 3, -4][i] })), seq.width, seq.height);
    const p = new StationPipeline(rough);
    const before = apart(canonicalToImageH(rough, DEFAULT_VIEW), H) / scale;
    p.resetEmpty(frame(0));
    const k = pxPerMm(DEFAULT_VIEW);
    const now = mul3(p.boardToImage, [1 / k, 0, -360 / k, 0, -1 / k, 360 / k, 0, 0, 1]);
    expect(before).toBeGreaterThan(1);
    expect(apart(now, H) / scale).toBeLessThan(0.6);
  });
});
