import { describe, expect, it } from "vitest";
import { calibrationBoardPoints, type Point } from "../board";
import { boardToImagePoint, calibrate, canonicalToBoard, boardToCanonical, DEFAULT_VIEW, imageToBoardPoint, validateCalibration } from "../calibration";
import { applyH, computeHomography, invert3, mul3, type Mat3 } from "../homography";

/** Pinhole camera looking at the board (z = 0) from C towards the bull. */
function project(C: [number, number, number], f: number, w: number, h: number) {
  const fwd = [-C[0], -C[1], -C[2]];
  const n = Math.hypot(...fwd);
  const z = fwd.map((v) => v / n);
  const up = [0, 1, 0];
  let x = [z[1] * up[2] - z[2] * up[1], z[2] * up[0] - z[0] * up[2], z[0] * up[1] - z[1] * up[0]];
  const xn = Math.hypot(...x);
  x = x.map((v) => v / xn);
  const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
  return (p: Point): Point => {
    const d = [p.x - C[0], p.y - C[1], -C[2]];
    const cx = x[0] * d[0] + x[1] * d[1] + x[2] * d[2];
    const cy = y[0] * d[0] + y[1] * d[1] + y[2] * d[2];
    const cz = z[0] * d[0] + z[1] * d[1] + z[2] * d[2];
    return { x: (f * cx) / cz + w / 2, y: (f * cy) / cz + h / 2 };
  };
}

describe("homography", () => {
  it("maps four points exactly and inverts", () => {
    const src = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
    const dst = [{ x: 10, y: 20 }, { x: 110, y: 25 }, { x: 105, y: 140 }, { x: 5, y: 120 }];
    const H = computeHomography(src, dst);
    src.forEach((p, i) => {
      const q = applyH(H, p);
      expect(q.x).toBeCloseTo(dst[i].x, 6);
      expect(q.y).toBeCloseTo(dst[i].y, 6);
    });
    const I = mul3(H, invert3(H));
    const id: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    I.forEach((v, i) => expect(v / I[8]).toBeCloseTo(id[i], 9));
  });
});

describe("calibrate", () => {
  const W = 1920, H = 1080;
  const C: [number, number, number] = [250, 300, 550];
  const f = 1400;
  const proj = project(C, f, W, H);
  const pts = calibrationBoardPoints().map(proj);
  const cal = calibrate(pts, W, H);

  it("maps board points to the right pixels", () => {
    for (const p of [{ x: 0, y: 0 }, { x: 50, y: -80 }, { x: -120, y: 33 }]) {
      const a = boardToImagePoint(cal, p);
      const b = proj(p);
      expect(a.x).toBeCloseTo(b.x, 4);
      expect(a.y).toBeCloseTo(b.y, 4);
      const back = imageToBoardPoint(cal, a);
      expect(back.x).toBeCloseTo(p.x, 4);
    }
  });
  it("recovers the focal length and the camera position", () => {
    expect(cal.focal).toBeCloseTo(f, 0);
    expect(cal.cameraFoot.x).toBeCloseTo(C[0], 0);
    expect(cal.cameraFoot.y).toBeCloseTo(C[1], 0);
    expect(cal.cameraDistance).toBeCloseTo(C[2], 0);
  });
  it("accepts a good calibration and rejects swapped points", () => {
    expect(validateCalibration(cal)).toBeNull();
    const swapped = calibrate([pts[0], pts[1], pts[3], pts[2]], W, H);
    expect(validateCalibration(swapped)).not.toBeNull();
  });
  it("converts between canonical pixels and board mm", () => {
    const p = { x: 12.5, y: -40 };
    const c = boardToCanonical(DEFAULT_VIEW, p);
    const b = canonicalToBoard(DEFAULT_VIEW, c.x, c.y);
    expect(b.x).toBeCloseTo(p.x, 9);
    expect(b.y).toBeCloseTo(p.y, 9);
  });
});
