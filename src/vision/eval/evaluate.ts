/**
 * Node-only evaluation harness: feeds still images of throw sequences into
 * the same pipeline the browser uses and compares the result with the labels.
 */
import fs from "node:fs";
import path from "node:path";
import jpeg from "jpeg-js";
import { calibrate, canonicalToImageH, DEFAULT_VIEW, type CanonicalView } from "../calibration";
import { warpPerspective, type RGBAImage } from "../image";
import { DartTracker, type Visit } from "../tracker";
import { alignToReference } from "../align";
import { mul3 } from "../homography";
import { refineWithModel } from "../pipeline";
import type { RunModel } from "../tipModel";

type SequenceMeta = {
  width: number;
  height: number;
  calibration: [number, number][];
  frames: { file: string; kind: string; darts: number; hand: boolean }[];
  visits: { darts: { label: string; x?: number; y?: number; hidden?: boolean; bounce?: boolean }[]; singlePull: boolean }[];
};

export type SequenceResult = {
  name: string;
  visits: { expected: string[]; got: string[]; ok: boolean; tipErrorsMm: number[] }[];
};

export type EvalOptions = { verbose?: boolean; calibrationNoisePx?: number; view?: CanonicalView; seed?: number; model?: RunModel | null; ignoreShadows?: boolean; stabilize?: boolean };

export function loadImage(file: string): RGBAImage {
  const buf = fs.readFileSync(file);
  const img = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true });
  return { width: img.width, height: img.height, data: img.data };
}

function rand(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) / 4294967296) * 2 - 1;
  };
}

/** Multiset comparison: the order in which darts are reported does not matter for the score. */
function sameDarts(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const x = [...a].sort();
  const y = [...b].sort();
  return x.every((v, i) => v === y[i]);
}

export async function evaluateSequence(folder: string, opts: EvalOptions = {}): Promise<SequenceResult> {
  const meta: SequenceMeta = JSON.parse(fs.readFileSync(path.join(folder, "sequence.json"), "utf8"));
  const r = rand(opts.seed ?? folder.length * 7919);
  const noise = opts.calibrationNoisePx ?? 0;
  const pts = meta.calibration.map(([x, y]) => ({ x: x + r() * noise, y: y + r() * noise }));
  const cal = calibrate(pts, meta.width, meta.height);
  const view = opts.view ?? DEFAULT_VIEW;
  let H = canonicalToImageH(cal, view);
  const tracker = new DartTracker({ view, cameraFoot: cal.cameraFoot, ignoreShadows: opts.ignoreShadows });
  const done: Visit[] = [];
  for (const f of meta.frames) {
    const img = loadImage(path.join(folder, f.file));
    let canon = warpPerspective(img, H, view.size, view.size);
    // like the station: follow camera drift by aligning with the empty board
    const ref = tracker.reference;
    if (opts.stabilize !== false && ref) {
      const a = alignToReference(ref, canon);
      if (a.ok && a.shift > 0.3) {
        H = mul3(H, a.H);
        canon = warpPerspective(img, H, view.size, view.size);
      }
    }
    const events = tracker.process(canon);
    if (opts.model && tracker.lastBefore) {
      for (const e of events) {
        if (e.type === "dart" && e.dart.tip) await refineWithModel(opts.model, tracker, view, tracker.lastBefore, canon, e.dart.id, e.dart.tip);
      }
    }
    for (const e of events) {
      if (e.type === "visit-done") done.push(e.visit);
      if (opts.verbose && e.type !== "occluded") {
        const extra = e.type === "dart" ? ` ${e.dart.score.label} (${e.dart.source})` : e.type === "pulling" ? ` missing=${e.missing}` : "";
        console.log(`${path.basename(folder)} ${f.file} [${f.kind}] ${e.type}${extra}`);
      }
    }
  }
  const visits = meta.visits.map((v, i) => {
    const expected = v.darts.map((d) => normalizeLabel(d.label));
    const got = done[i] ? done[i].darts.map((d) => normalizeLabel(d.score.label)) : [];
    const tipErrorsMm: number[] = [];
    if (done[i]) {
      const truths = v.darts.filter((d) => d.x !== undefined);
      for (const d of done[i].darts) {
        if (!d.tip) continue;
        const best = Math.min(...truths.map((t) => Math.hypot(t.x! - d.tip!.x, t.y! - d.tip!.y)));
        if (Number.isFinite(best)) tipErrorsMm.push(best);
      }
    }
    return { expected, got, ok: sameDarts(expected, got), tipErrorsMm };
  });
  return { name: path.basename(folder), visits };
}

function normalizeLabel(l: string): string {
  if (l === "DB" || l === "Bull") return "Bull";
  if (l === "B") return "25";
  return l;
}

export async function evaluateFolder(dir: string, opts: EvalOptions = {}) {
  const index: string[] = fs.existsSync(path.join(dir, "index.json"))
    ? JSON.parse(fs.readFileSync(path.join(dir, "index.json"), "utf8"))
    : fs.readdirSync(dir).filter((d) => fs.existsSync(path.join(dir, d, "sequence.json")));
  const results: SequenceResult[] = [];
  for (const name of index) results.push(await evaluateSequence(path.join(dir, name), opts));
  let visits = 0, visitsOk = 0, darts = 0, dartsOk = 0;
  const errs: number[] = [];
  for (const res of results) {
    for (const v of res.visits) {
      visits++;
      if (v.ok) visitsOk++;
      errs.push(...v.tipErrorsMm);
      const g = [...v.got];
      for (const e of v.expected) {
        darts++;
        const k = g.indexOf(e);
        if (k >= 0) {
          dartsOk++;
          g.splice(k, 1);
        }
      }
      if (opts.verbose && !v.ok) console.log(`  FEHLER ${res.name}: erwartet ${v.expected.join(" ")} | erkannt ${v.got.join(" ")}`);
    }
  }
  errs.sort((a, b) => a - b);
  const pct = (a: number, b: number) => (b ? Math.round((1000 * a) / b) / 10 : 0);
  return {
    results,
    summary: {
      sequences: results.length,
      visits,
      visitsCorrectWithoutCorrection: visitsOk,
      visitAccuracyPercent: pct(visitsOk, visits),
      darts,
      dartAccuracyPercent: pct(dartsOk, darts),
      tipErrorMedianMm: errs.length ? Math.round(errs[Math.floor(errs.length / 2)] * 10) / 10 : null,
      tipErrorP90Mm: errs.length ? Math.round(errs[Math.floor(errs.length * 0.9)] * 10) / 10 : null,
    },
  };
}

/** Load an ONNX tip model with onnxruntime-node (evaluation only). */
export async function loadNodeModel(file: string): Promise<RunModel> {
  const ort = await import("onnxruntime-node");
  const session = await ort.InferenceSession.create(file);
  return async (input, dims) => {
    const res = await session.run({ input: new ort.Tensor("float32", input, dims) });
    return res.output.data as Float32Array;
  };
}
