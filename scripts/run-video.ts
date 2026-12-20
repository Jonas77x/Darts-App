/**
 * Runs the station on a recorded video, like the phone does: small frames
 * for the motion gate every 80 ms, full frames when the picture settles.
 * The board is found automatically from the first second of the video.
 *
 *   npx tsx scripts/run-video.ts VIDEO [--model public/models/tip.onnx] [--out /tmp/video-debug] [--start SEC]
 *
 * Needs ffmpeg / ffprobe on the PATH.
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";
import { autoCalibrate } from "../src/vision/autocalib";
import { calibrate, boardToCanonical } from "../src/vision/calibration";
import { createImage, type RGBAImage } from "../src/vision/image";
import { StationPipeline } from "../src/vision/pipeline";
import { loadNodeModel } from "../src/vision/eval/evaluate";

const args = process.argv.slice(2);
const video = args[0];
const opt = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const outDir = opt("--out") ?? "/tmp/video-debug";
const startSec = Number(opt("--start") ?? 0);
const modelFile = opt("--model");
fs.mkdirSync(outDir, { recursive: true });

const probe = JSON.parse(
  execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:stream_side_data=rotation", "-of", "json", video]).toString(),
);
// ffmpeg auto-rotates by the rotation metadata (iPhone videos)
let { width, height } = probe.streams[0] as { width: number; height: number };
const rot = Math.abs(Number(probe.streams[0].side_data_list?.find((d: { rotation?: number }) => d.rotation !== undefined)?.rotation ?? 0));
if (rot === 90 || rot === 270) [width, height] = [height, width];
console.log(`video ${width}x${height}${rot ? ` (rotated ${rot}°)` : ""}`);

const SMALL_WIDTH = 320;
const FPS = 12.5;

function resize(src: RGBAImage, w: number, h: number): RGBAImage {
  const out = createImage(w, h);
  const sx = src.width / w, sy = src.height / h;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      // box filter over the source area
      const x0 = Math.floor(x * sx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx));
      const y0 = Math.floor(y * sy), y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
      let r = 0, g = 0, b = 0, n = 0;
      for (let yy = y0; yy < y1; yy++)
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * src.width + xx) * 4;
          r += src.data[i];
          g += src.data[i + 1];
          b += src.data[i + 2];
          n++;
        }
      const o = (y * w + x) * 4;
      out.data[o] = r / n;
      out.data[o + 1] = g / n;
      out.data[o + 2] = b / n;
      out.data[o + 3] = 255;
    }
  return out;
}

function savePng(img: RGBAImage, file: string) {
  const png = new PNG({ width: img.width, height: img.height });
  png.data = Buffer.from(img.data);
  fs.writeFileSync(file, PNG.sync.write(png));
}

async function* frames(): AsyncGenerator<RGBAImage> {
  const ff = spawn("ffmpeg", ["-v", "error", "-ss", String(startSec), "-i", video, "-vf", `fps=${FPS}`, "-f", "rawvideo", "-pix_fmt", "rgba", "-"]);
  const size = width * height * 4;
  let buf = Buffer.alloc(0);
  for await (const chunk of ff.stdout) {
    buf = Buffer.concat([buf, chunk as Buffer]);
    while (buf.length >= size) {
      yield { width, height, data: new Uint8ClampedArray(buf.subarray(0, size)) };
      buf = buf.subarray(size);
    }
  }
}

async function main() {
  let p: StationPipeline | null = null;
  let n = 0;
  const model = modelFile ? await loadNodeModel(modelFile) : null;
  const smallH = Math.round((SMALL_WIDTH * height) / width);
  for await (const full of frames()) {
    const t = (startSec + n++ / FPS).toFixed(1);
    if (!p) {
      if (n < 6) continue; // let the exposure settle
      const found = autoCalibrate(full);
      if (!found) {
        if (n % 12 === 0) console.log(`${t}s board not found yet`);
        continue;
      }
      console.log(`${t}s board found, quality ${found.quality.toFixed(2)}; ${found.warnings.join(" | ") || "checks ok"}`);
      console.log("points", found.points.map((q) => `${q.x.toFixed(1)},${q.y.toFixed(1)}`).join("  "));
      p = new StationPipeline(calibrate(found.points, width, height), { ignoreShadows: !args.includes("--no-shadow-filter") });
      p.tipModel = model;
      p.resetEmpty(full);
      savePng(p.warp(full), path.join(outDir, "empty.png"));
      continue;
    }
    const st = p.tick(resize(full, SMALL_WIDTH, smallH), Number(t) * 1000);
    if (!st.settled) continue;
    const { events, frame } = await p.settleRefined(full, Number(t) * 1000);
    const d = p.tracker.lastDiff;
    const desc = events.map((e) => e.type + (e.type === "dart" || e.type === "dart-updated" ? ` ${e.dart.score.label}${e.dart.tip ? "" : "(?)"}` : "")).join(", ");
    console.log(
      `${t}s still #${frame.index} noise ${st.noise.toFixed(1)} light ${st.brightness.toFixed(0)}` +
        (d ? ` chg ${d.changedFraction.toFixed(4)}` : "") + (p.lastAlign ? ` al ${p.lastAlign.ok ? "" : "!"}${p.lastAlign.shift.toFixed(1)}` : "") +
        (desc ? `  -> ${desc}` : "") +
        `  [${p.tracker.visit.phase} ${p.tracker.visit.darts.map((x) => x.score.label + (x.removed ? "x" : "")).join(",")}]`,
    );
    // debug picture: top-down view, change mask red, tips green
    const c = frame.canonical;
    const img: RGBAImage = { width: c.width, height: c.height, data: new Uint8ClampedArray(c.data) };
    if (d) for (let i = 0; i < c.width * c.height; i++) if (d.mask[i]) img.data[i * 4] = 255;
    for (const dart of [...p.tracker.visit.darts]) {
      if (!dart.tip) continue;
      const q = boardToCanonical(p.view, dart.tip);
      for (let dy = -3; dy <= 3; dy++)
        for (let dx = -3; dx <= 3; dx++) {
          const x = Math.round(q.x) + dx, y = Math.round(q.y) + dy;
          if (x < 0 || y < 0 || x >= c.width || y >= c.height) continue;
          const i = (y * c.width + x) * 4;
          img.data[i] = 0;
          img.data[i + 1] = 255;
          img.data[i + 2] = 0;
        }
    }
    savePng(img, path.join(outDir, `still-${String(frame.index).padStart(3, "0")}.png`));
  }
  if (!p) console.log("board never found");
  else console.log(`visits: ${p.tracker.history.map((v) => v.darts.map((x) => x.score.label).join(" ")).join(" | ")}`);
}

void main();
