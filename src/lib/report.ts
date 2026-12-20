import { zipSync, strToU8 } from "fflate";
import type { RGBAImage } from "@/vision/image";
import type { StationPipeline } from "@/vision/pipeline";
import { toJpeg } from "./camera";
import { logEntries } from "./stationLog";

async function jpegBytes(img: RGBAImage, maxSide: number): Promise<Uint8Array> {
  const { blob } = await toJpeg(img, undefined, maxSide, 0.85);
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * A zip for Claude: what the station saw and did. The current camera
 * picture, the flattened pictures of the last still pictures and of the
 * empty board, the log and the settings. Nothing is sent anywhere: the
 * player shares the file.
 */
export async function buildReport(p: StationPipeline | null, now: RGBAImage | null, info: Record<string, unknown>): Promise<File> {
  const files: Record<string, Uint8Array> = {};
  const detail: Record<string, unknown> = { ...info, userAgent: navigator.userAgent, createdAt: new Date().toISOString() };
  if (now) files["kamera-jetzt.jpg"] = await jpegBytes(now, 1920);
  if (p) {
    detail.calibration = { points: p.cal.points, width: p.cal.imageWidth, height: p.cal.imageHeight };
    detail.currentPoints = p.currentPoints();
    detail.realignCount = p.realignCount;
    detail.lastRecovery = p.lastRecovery;
    detail.lastAlign = p.lastAlign && { ok: p.lastAlign.ok, shift: p.lastAlign.shift, inliers: p.lastAlign.inliers };
    detail.settleCount = p.settleCount;
    detail.phase = p.tracker.visit.phase;
    detail.visits = [...p.tracker.history, p.tracker.visit].map((v) => ({
      id: v.id,
      phase: v.phase,
      darts: v.darts.map((d) => ({ score: d.score.label, tip: d.tip, source: d.source, corrected: d.corrected ?? false, frame: d.frame })),
    }));
    if (now && now.width === p.cal.imageWidth && now.height === p.cal.imageHeight) files["flach-jetzt.jpg"] = await jpegBytes(p.warp(now), 720);
    const ref = p.tracker.reference;
    if (ref) files["flach-leere-scheibe.jpg"] = await jpegBytes(ref, 720);
    for (const [i, f] of p.recent) files[`standbild-${String(i).padStart(4, "0")}-flach.jpg`] = await jpegBytes(f.canonical, 720);
    if (p.lastSettled) files["standbild-letztes-kamera.jpg"] = await jpegBytes(p.lastSettled.full, 1920);
  }
  files["info.json"] = strToU8(JSON.stringify(detail, null, 1));
  files["protokoll.json"] = strToU8(JSON.stringify(logEntries()));
  const zip = zipSync(files, { level: 0 });
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
  return new File([zip as BlobPart], `darts-bericht-${stamp}.zip`, { type: "application/zip" });
}
