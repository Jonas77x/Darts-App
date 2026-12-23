/**
 * "Bilder zum Lernen schicken": the station sends what it saw and did to the online
 * database (table station_reports), so Claude can follow a session without
 * the player sending files. Anyone may add reports, only Claude's reader key
 * can read them (supabase/migrations/0002_station_reports.sql).
 * Sending never blocks the station: a small queue, one request at a time.
 * Without internet the darts wait, everything else is dropped after a few tries.
 * Every dart is sent, big pictures only when something was unclear (reportSpace.ts).
 */
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "@/data/config";
import type { Point } from "@/vision/board";
import { boardToCanonical, type CanonicalView } from "@/vision/calibration";
import type { RGBAImage } from "@/vision/image";
import type { DartCrop } from "@/vision/pipeline";
import type { TrackedDart } from "@/vision/tracker";
import { toJpeg } from "./camera";
import { leastNeeded, ReportSpace } from "./reportSpace";
import { logSince } from "./stationLog";

type Item = { kind: string; data: unknown; image: Promise<string | null>; tries: number };

const DEVICE_KEY = "darts.station.device";
const MAX_QUEUE = 120; // about 8 MB of darts

let enabled = true;
let session = "";
let sentLog = 0;
const queue: Item[] = [];
let busy = false;
const space = new ReportSpace();

function device(): string {
  let d = localStorage.getItem(DEVICE_KEY);
  if (!d) {
    d = `st-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(DEVICE_KEY, d);
  }
  return d;
}

export function configureUpload(on: boolean, sessionId: string) {
  enabled = on && Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
  session = sessionId;
}

async function jpegBase64(img: RGBAImage, maxSide: number, quality: number): Promise<string> {
  const { blob } = await toJpeg(img, undefined, maxSide, quality);
  return blobBase64(blob);
}

/** Queue a report; the picture (if any) is shrunk to maxSide and sent as JPEG. */
export function sendReport(kind: string, data: unknown, image?: RGBAImage | null, maxSide = 720, quality = 0.8) {
  if (!enabled) return;
  if (queue.length >= MAX_QUEUE) {
    // never the first one: it may be on its way
    queue.splice(1 + leastNeeded(queue.slice(1).map((i) => i.kind)), 1);
  }
  // copy the pixels now: the frame buffers are reused
  const img = image && space.wantsPicture(kind, data, performance.now()) ? { width: image.width, height: image.height, data: new Uint8ClampedArray(image.data) } : null;
  queue.push({ kind, data, image: img ? jpegBase64(img, maxSide, quality).catch(() => null) : Promise.resolve(null), tries: 0 });
  void pump();
}

/** Send the log entries written since the last time. */
export function sendLog() {
  if (!enabled) return;
  const entries = logSince(sentLog);
  if (!entries.length) return;
  sentLog = entries[entries.length - 1].seq;
  sendReport("log", { entries });
}

async function blobBase64(b: Blob): Promise<string> {
  const buf = new Uint8Array(await b.arrayBuffer());
  let s = "";
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

type Outcome = "sent" | "refused" | "offline";

async function post(kind: string, data: unknown, image: string | null): Promise<Outcome> {
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/station_reports`, {
      method: "POST",
      headers: { apikey: SUPABASE_ANON_KEY, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ device: device(), session, kind, data: data ?? {}, image }),
    });
    if (res.ok) return "sent";
    return res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429 ? "refused" : "offline";
  } catch {
    return "offline";
  }
}

/**
 * One dart for training and testing the detection: the window before and
 * after it landed, side by side in one picture, with both measurements and
 * the final (maybe corrected) position in window px.
 */
export function sendDart(visit: number, dart: TrackedDart, crop: DartCrop, view: CanonicalView) {
  const { before, after, left, top } = crop;
  const w = before.width, h = before.height;
  const both = { width: 2 * w, height: h, data: new Uint8ClampedArray(2 * w * h * 4) };
  for (let y = 0; y < h; y++) {
    both.data.set(before.data.subarray(y * w * 4, (y + 1) * w * 4), 2 * y * w * 4);
    both.data.set(after.data.subarray(y * w * 4, (y + 1) * w * 4), (2 * y + 1) * w * 4);
  }
  const at = (p: Point | null) => p && { x: +(p.x - left).toFixed(2), y: +(p.y - top).toFixed(2) };
  sendReport(
    "dart",
    {
      visit,
      dart: dart.id,
      left,
      top,
      classic: at(crop.classic),
      model: crop.model && { ...at(crop.model.tip), sure: +crop.model.confidence.toFixed(3) },
      tip: at(dart.tip && boardToCanonical(view, dart.tip)),
      score: dart.score.label,
      source: dart.source,
      corrected: dart.corrected,
      picked: dart.picked ?? false,
    },
    both,
    2 * w,
    0.92,
  );
}

async function pump() {
  if (busy) return;
  busy = true;
  try {
    while (queue.length) {
      const item = queue[0];
      const outcome = await post(item.kind, item.data, await item.image);
      if (outcome !== "offline" || (++item.tries >= 3 && item.kind !== "dart")) queue.shift();
      else await new Promise((r) => setTimeout(r, Math.min(60_000, 5000 * item.tries)));
    }
  } finally {
    busy = false;
  }
}
