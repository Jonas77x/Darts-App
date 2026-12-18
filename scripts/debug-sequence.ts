/**
 * Writes the top-down view of every still image of a sequence with the
 * change mask (red), the true tips (magenta) and the detected tips (green).
 *   npx tsx scripts/debug-sequence.ts SEQUENCE_DIR [MAX_FRAMES] [OUT_DIR]
 */
import fs from "node:fs";
import { PNG } from "pngjs";
import { loadImage } from "../src/vision/eval/evaluate";
import { calibrate, canonicalToImageH, DEFAULT_VIEW, boardToCanonical } from "../src/vision/calibration";
import { warpPerspective } from "../src/vision/image";
import { DartTracker } from "../src/vision/tracker";
const dir = process.argv[2]; const upto = Number(process.argv[3] ?? 99); const outDir = process.argv[4] ?? "/tmp/dbg";
fs.mkdirSync(outDir, { recursive: true });
const meta = JSON.parse(fs.readFileSync(dir + "/sequence.json", "utf8"));
const cal = calibrate(meta.calibration.map(([x, y]: number[]) => ({ x, y })), meta.width, meta.height);
const H = canonicalToImageH(cal, DEFAULT_VIEW);
const tr = new DartTracker({ view: DEFAULT_VIEW, cameraFoot: cal.cameraFoot });
const S = 720;
function dot(png: PNG, x: number, y: number, c: number[], r = 2) { for (let dx=-r;dx<=r;dx++) for (let dy=-r;dy<=r;dy++){ const xx=Math.round(x)+dx, yy=Math.round(y)+dy; if (xx<0||yy<0||xx>=S||yy>=S) continue; const i=(yy*S+xx)*4; png.data[i]=c[0];png.data[i+1]=c[1];png.data[i+2]=c[2];} }
meta.frames.slice(0, upto).forEach((f: { file: string; kind: string }, idx: number) => {
  const c = warpPerspective(loadImage(dir + "/" + f.file), H, S, S);
  const ev = tr.process(c);
  const png = new PNG({ width: S, height: S }); png.data = Buffer.from(c.data);
  const d = tr.lastDiff;
  if (d) for (let i = 0; i < S*S; i++) if (d.mask[i]) { png.data[i*4] = 255; png.data[i*4+1] >>= 1; png.data[i*4+2] >>= 1; }
  for (const v of meta.visits as { darts: { x?: number; y?: number }[] }[]) for (const t of v.darts) if (t.x !== undefined && t.y !== undefined) { const p = boardToCanonical(DEFAULT_VIEW, { x: t.x, y: t.y }); dot(png, p.x, p.y, [255,0,255]); }
  for (const dd of [...tr.visit.darts, ...tr.history.flatMap(v=>v.darts)]) if (dd.tip) { const p = boardToCanonical(DEFAULT_VIEW, dd.tip); dot(png, p.x, p.y, [0,255,0], 3); }
  fs.writeFileSync(`${outDir}/f${String(idx).padStart(3,"0")}.png`, PNG.sync.write(png));
  console.log(f.file, f.kind, ev.filter(e=>e.type!=="occluded").map(e=>e.type + (e.type==="dart"? " "+e.dart.score.label:"")).join(", "), d ? `chg=${d.changedFraction.toFixed(4)} thr=${d.threshold.toFixed(1)}` : "");
});
