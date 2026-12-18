import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import jpeg from "jpeg-js";
import { autoCalibrate } from "../src/vision/autocalib";
import { computeHomography, applyH } from "../src/vision/homography";
import { calibrationBoardPoints, polar } from "../src/vision/board";

const root = process.argv[2];
const frameIdx = Number(process.argv[3] ?? 0);
const dirs = readdirSync(root).filter((d) => existsSync(join(root, d, "sequence.json"))).sort();
const errs: number[] = [];
for (const d of dirs) {
  const seq = JSON.parse(readFileSync(join(root, d, "sequence.json"), "utf8"));
  const f = seq.frames[Math.min(frameIdx, seq.frames.length - 1)].file;
  const raw = jpeg.decode(readFileSync(join(root, d, f)), { useTArray: true });
  const t0 = performance.now();
  const res = autoCalibrate({ width: raw.width, height: raw.height, data: raw.data });
  const ms = performance.now() - t0;
  if (!res) {
    console.log(d, "NOT FOUND", ms.toFixed(0) + "ms");
    errs.push(1e9);
    continue;
  }
  const truth = seq.calibration.map(([x, y]: number[]) => ({ x, y }));
  const Ht = computeHomography(calibrationBoardPoints(), truth);
  const He = computeHomography(calibrationBoardPoints(), res.points);
  // mean pixel error over board points, expressed in mm via local scale
  let e = 0, scale = 0;
  for (let r = 20; r <= 170; r += 30)
    for (let a = 0; a < 360; a += 30) {
      const p = applyH(Ht, polar(r, a)), q = applyH(He, polar(r, a));
      const p2 = applyH(Ht, polar(r + 1, a));
      scale += Math.hypot(p2.x - p.x, p2.y - p.y);
      e += Math.hypot(p.x - q.x, p.y - q.y);

    }
  const mm = e / scale;
  errs.push(mm);
  console.log(d, `err ${mm.toFixed(2)} mm`, `q ${res.quality.toFixed(2)}`, `${ms.toFixed(0)}ms`, res.warnings.join(" | "));
}
errs.sort((a, b) => a - b);
console.log("median", errs[errs.length >> 1].toFixed(2), "ok(<3mm)", errs.filter((e) => e < 3).length, "/", errs.length);
