import type { Point } from "@/vision/board";
import { boardToCanonical, boardToImagePoint } from "@/vision/calibration";
import type { RGBAImage } from "@/vision/image";
import { boardBox, type StationPipeline } from "@/vision/pipeline";
import type { Visit } from "@/vision/tracker";
import { toJpeg } from "./camera";
import { saveSample } from "./trainingStore";

/**
 * Store the camera image that shows all darts of a visit, cropped around the
 * board, together with the final (possibly corrected) dart positions.
 * Returns false if the image is no longer in memory.
 */
export async function saveVisitSample(p: StationPipeline, v: Visit, frameIndex: number | undefined, id: string, session: string): Promise<boolean> {
  if (frameIndex === undefined) return false;
  const frame = p.recent.get(frameIndex);
  if (!frame) return false;
  const { blob, scale, crop } = await toJpeg(frame.full, boardBox(p.cal));
  const toCrop = (pt: Point): [number, number] => {
    const ip = boardToImagePoint(p.cal, pt);
    return [(ip.x - crop.x) * scale, (ip.y - crop.y) * scale];
  };
  const darts = v.darts
    .filter((d) => d.tip && d.frame <= frameIndex && d.source !== "missing")
    .map((d) => {
      const [x, y] = toCrop(d.tip!);
      return { x, y, label: d.score.label, corrected: d.corrected, source: d.source };
    });
  const tips = [];
  for (const d of v.darts) {
    const crop = p.dartCrops.get(d.id);
    if (!crop || d.source === "missing") continue;
    const c = d.tip ? boardToCanonical(p.view, d.tip) : null;
    const inside = c && c.x - crop.left >= 0 && c.y - crop.top >= 0 && c.x - crop.left < crop.after.width && c.y - crop.top < crop.after.height;
    tips.push({
      before: await toPng(crop.before),
      after: await toPng(crop.after),
      tip: inside ? ([c!.x - crop.left, c!.y - crop.top] as [number, number]) : null,
      label: d.score.label,
      corrected: d.corrected,
      source: d.source,
    });
  }
  await saveSample({
    tips,
    id,
    createdAt: Date.now(),
    session,
    visitId: v.id,
    width: Math.round(crop.w * scale),
    height: Math.round(crop.h * scale),
    image: blob,
    calibration: p.cal.points.map((q) => [(q.x - crop.x) * scale, (q.y - crop.y) * scale] as [number, number]),
    darts,
    corrected: v.darts.some((d) => d.corrected),
  });
  return true;
}

async function toPng(img: RGBAImage): Promise<Blob> {
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG fehlgeschlagen"))), "image/png"));
}
