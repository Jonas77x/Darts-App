/**
 * Runs the dart detection on real before/after pictures from the station
 * (top-down view) and compares the tips with positions measured by hand.
 *
 *   npx tsx scripts/eval-pairs.ts DIR [--model public/models/tip.onnx]
 *
 * DIR holds meta.json ([{ k, tip: [x, y] in canonical px, score }]) and
 * <k>-b.png / <k>-a.png, whole views or windows with their "origin" (see
 * training/reports_to_pairs.py). The pictures come from players' phones, so they stay
 * out of the repository.
 */
import fs from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";
import { scoreAt } from "../src/vision/board";
import { canonicalToBoard, DEFAULT_VIEW } from "../src/vision/calibration";
import { loadNodeModel } from "../src/vision/eval/evaluate";
import type { RGBAImage } from "../src/vision/image";
import { cropImage, refineNewDarts } from "../src/vision/pipeline";
import { DartTracker, fieldChoices } from "../src/vision/tracker";

const args = process.argv.slice(2);
const opt = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
type Pair = { k: string; tip: [number, number]; score: string; origin?: [number, number] };

/** A whole top-down view, or a window of it (from reports_to_pairs.py) put back in its place. */
function load(file: string, origin?: [number, number]): RGBAImage {
  const p = PNG.sync.read(fs.readFileSync(file));
  const img = { width: p.width, height: p.height, data: new Uint8ClampedArray(p.data) };
  return origin ? { ...cropImage(img, -origin[0], -origin[1], DEFAULT_VIEW.size) } : img;
}

async function main() {
  const dir = args[0];
  const pairs: Pair[] = JSON.parse(fs.readFileSync(path.join(dir, "meta.json"), "utf8"));
  const modelFile = opt("--model");
  const model = modelFile ? await loadNodeModel(modelFile) : null;
  const foot = (opt("--foot") ?? "-460,127").split(",").map(Number);
  const errs: number[] = [];
  let right = 0;
  for (const p of pairs) {
    const before = load(path.join(dir, `${p.k}-b.png`), p.origin);
    const after = load(path.join(dir, `${p.k}-a.png`), p.origin);
    const t = new DartTracker({ view: DEFAULT_VIEW, cameraFoot: { x: foot[0], y: foot[1] }, ignoreShadows: !args.includes("--no-shadow-filter") });
    t.reset(before);
    const events = t.process(after);
    const found = events.flatMap((e) => (e.type === "dart" ? [e.dart] : []));
    const truth = canonicalToBoard(DEFAULT_VIEW, p.tip[0] + (p.origin?.[0] ?? 0), p.tip[1] + (p.origin?.[1] ?? 0));
    const dist = (q: { x: number; y: number } | null) => (q ? Math.hypot(q.x - truth.x, q.y - truth.y) : Infinity);
    const classic = found.map((d) => d.tip && { ...d.tip });
    const res = model ? await refineNewDarts(model, t, DEFAULT_VIEW, before, after, events) : { events, answers: new Map<number, { confidence: number } | null>() };
    const darts = res.events.flatMap((e) => (e.type === "dart" ? [e.dart] : []));
    const sure = darts.map((d) => res.answers.get(d.id)?.confidence ?? 0);
    const best = darts.slice().sort((a, b) => dist(a.tip) - dist(b.tip))[0];
    const err = best ? dist(best.tip) : Infinity;
    const got = best?.tip ? scoreAt(best.tip).label : "-";
    if (got === p.score) right++;
    errs.push(err);
    const c0 = Math.min(...classic.map(dist));
    console.log(`${p.k.padEnd(5)} ${got === p.score ? "OK " : "BAD"} want ${p.score.padEnd(4)} got ${got.padEnd(4)} error ${err.toFixed(1).padStart(5)} mm (before the model ${c0.toFixed(1)}, sure ${sure.map((x) => x.toFixed(2)).join(" ")})${darts.length === 1 ? "" : ` ${darts.length} darts`}${best?.uncertain ? ` asks: ${fieldChoices(best).map((c) => c.score.label).join(" ") || "-"}` : ""}`);
  }
  errs.sort((a, b) => a - b);
  console.log(`${right}/${pairs.length} fields right, median ${errs[errs.length >> 1].toFixed(1)} mm, 90 % within ${errs[Math.floor(errs.length * 0.9)].toFixed(1)} mm`);
}
main();
