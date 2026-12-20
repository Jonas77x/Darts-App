/**
 * "Claude schaut mit": the station sends what it saw and did to the online
 * database (table station_reports), so Claude can follow a session without
 * the player sending files. Anyone may add reports, only Claude's reader key
 * can read them (supabase/migrations/0002_station_reports.sql).
 * Sending never blocks the station: a small queue, one request at a time,
 * failed reports are tried again a few times and then dropped.
 */
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "@/data/config";
import type { RGBAImage } from "@/vision/image";
import { toJpeg } from "./camera";
import { logSince } from "./stationLog";

type Item = { kind: string; data: unknown; image: Promise<string | null>; tries: number };

const DEVICE_KEY = "darts.station.device";
const MAX_QUEUE = 40;

let enabled = true;
let session = "";
let sentLog = 0;
const queue: Item[] = [];
let busy = false;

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

async function jpegBase64(img: RGBAImage, maxSide: number): Promise<string> {
  const { blob } = await toJpeg(img, undefined, maxSide, 0.8);
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = "";
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Queue a report; the picture (if any) is shrunk to maxSide and sent as JPEG. */
export function sendReport(kind: string, data: unknown, image?: RGBAImage | null, maxSide = 720) {
  if (!enabled) return;
  if (queue.length >= MAX_QUEUE) queue.shift();
  // copy the pixels now: the frame buffers are reused
  const img = image ? { width: image.width, height: image.height, data: new Uint8ClampedArray(image.data) } : null;
  queue.push({ kind, data, image: img ? jpegBase64(img, maxSide).catch(() => null) : Promise.resolve(null), tries: 0 });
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

async function pump() {
  if (busy) return;
  busy = true;
  try {
    while (queue.length) {
      const item = queue[0];
      let ok = false;
      try {
        const res = await fetch(`${SUPABASE_URL}/rest/v1/station_reports`, {
          method: "POST",
          headers: { apikey: SUPABASE_ANON_KEY, "Content-Type": "application/json", Prefer: "return=minimal" },
          body: JSON.stringify({ device: device(), session, kind: item.kind, data: item.data ?? {}, image: await item.image }),
        });
        ok = res.ok;
        // a refused report (too big, no table yet) will not get better by trying again
        if (!ok && res.status >= 400 && res.status < 500) item.tries = 99;
      } catch {
        ok = false;
      }
      if (ok || ++item.tries >= 3) queue.shift();
      else await new Promise((r) => setTimeout(r, 5000));
    }
  } finally {
    busy = false;
  }
}
