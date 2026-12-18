import { readFileSync } from "node:fs";
import path from "node:path";
import jpeg from "jpeg-js";
import { describe, expect, it } from "vitest";
import { autoCalibrate, fitEllipse, homographyFromConic } from "../autocalib";
import { calibrationBoardPoints, polar, type Point } from "../board";
import { applyH, computeHomography } from "../homography";

function load(file: string) {
  const raw = jpeg.decode(readFileSync(file), { useTArray: true });
  return { width: raw.width, height: raw.height, data: raw.data };
}

/** Mean distance in mm between two calibrations, over the scoring area. */
function errorMm(truth: Point[], found: Point[]): number {
  const Ht = computeHomography(calibrationBoardPoints(), truth);
  const He = computeHomography(calibrationBoardPoints(), found);
  let e = 0, scale = 0;
  for (let r = 20; r <= 170; r += 30)
    for (let a = 0; a < 360; a += 30) {
      const p = applyH(Ht, polar(r, a)), q = applyH(He, polar(r, a)), p2 = applyH(Ht, polar(r + 1, a));
      e += Math.hypot(p.x - q.x, p.y - q.y);
      scale += Math.hypot(p2.x - p.x, p2.y - p.y);
    }
  return e / scale;
}

describe("automatic calibration", () => {
  it("finds board and fields in an empty-board picture", () => {
    const dir = path.join(import.meta.dirname, "fixtures", "seq000");
    const seq = JSON.parse(readFileSync(path.join(dir, "sequence.json"), "utf8"));
    const res = autoCalibrate(load(path.join(dir, seq.frames[0].file)));
    expect(res).not.toBeNull();
    const truth = seq.calibration.map(([x, y]: number[]) => ({ x, y }));
    expect(errorMm(truth, res!.points)).toBeLessThan(1.5);
    expect(res!.quality).toBeGreaterThan(0.6);
  });

  it("copes with a harder picture (light, blur, clutter)", () => {
    const dir = path.join(import.meta.dirname, "fixtures-calib");
    const seq = JSON.parse(readFileSync(path.join(dir, "warm.json"), "utf8"));
    const res = autoCalibrate(load(path.join(dir, "warm.jpg")));
    expect(res).not.toBeNull();
    const truth = seq.calibration.map(([x, y]: number[]) => ({ x, y }));
    expect(errorMm(truth, res!.points)).toBeLessThan(1.5);
  });

  it("recovers a perspective board from its ring and bull", () => {
    const truth = [
      { x: 410, y: 120 },
      { x: 430, y: 560 },
      { x: 240, y: 330 },
      { x: 640, y: 350 },
    ];
    const H = computeHomography(calibrationBoardPoints(), truth);
    const ring: Point[] = [];
    for (let a = 0; a < 360; a += 5) ring.push(applyH(H, polar(170, a)));
    const e = fitEllipse(ring)!;
    const c = Math.cos(e.angle), s = Math.sin(e.angle);
    // conic of the fitted ellipse, as autoCalibrate builds it
    const conic = (() => {
      const RT = [
        [c, s, -(c * e.cx + s * e.cy)],
        [-s, c, -(-s * e.cx + c * e.cy)],
        [0, 0, 1],
      ];
      const D = [1 / (e.a * e.a), 1 / (e.b * e.b), -1];
      return [0, 1, 2].map((i) => [0, 1, 2].map((j) => RT[0][i] * D[0] * RT[0][j] + RT[1][i] * D[1] * RT[1][j] + RT[2][i] * D[2] * RT[2][j]));
    })();
    const bull = applyH(H, { x: 0, y: 0 });
    let best = Infinity;
    for (let k = 0; k < 360; k += 1) {
      const H2 = homographyFromConic(conic, bull, 170, (k * Math.PI) / 180)!;
      const pts = calibrationBoardPoints().map((p) => applyH(H2, p));
      best = Math.min(best, errorMm(truth, pts));
    }
    expect(best).toBeLessThan(0.5);
  });
});
