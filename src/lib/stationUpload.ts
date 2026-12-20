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
import { allSamples } from "./trainingStore";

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
  return blobBase64(blob);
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

async function blobBase64(b: Blob): Promise<string> {
  const buf = new Uint8Array(await b.arrayBuffer());
  let s = "";
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

async function post(kind: string, data: unknown, image: string | null): Promise<boolean> {
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/station_reports`, {
      method: "POST",
      headers: { apikey: SUPABASE_ANON_KEY, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ device: device(), session, kind, data: data ?? {}, image }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

const SENT_SAMPLES_KEY = "darts.station.sentSamples";
let samplesRunning = false;

/**
 * Send the training pictures saved on this phone (every visit since the
 * station was first used), each once. Runs in the background, one after
 * the other, and stops at the first failure (tried again next time).
 */
export async function sendTrainingSamples(): Promise<number> {
  if (!enabled || samplesRunning) return 0;
  samplesRunning = true;
  let n = 0;
  try {
    const sent = new Set<string>(JSON.parse(localStorage.getItem(SENT_SAMPLES_KEY) ?? "[]"));
    const samples = (await allSamples()).filter((s) => !sent.has(s.id)).sort((a, b) => a.createdAt - b.createdAt);
    for (const s of samples) {
      if (!enabled) break;
      const tips = s.tips ?? [];
      const data = { id: s.id, session: s.session, visitId: s.visitId, createdAt: new Date(s.createdAt).toISOString(), width: s.width, height: s.height, calibration: s.calibration, darts: s.darts, corrected: s.corrected, tips: tips.length };
      if (!(await post("training", data, await blobBase64(s.image)))) break;
      // the windows around each dart (for the tip model) go one by one: a row has a size limit
      let ok = true;
      for (const [k, t] of tips.entries()) {
        const d = { sample: s.id, k, tip: t.tip, label: t.label, corrected: t.corrected, source: t.source, before: await blobBase64(t.before) };
        if (!(await post("training-tip", d, await blobBase64(t.after)))) {
          ok = false;
          break;
        }
      }
      if (!ok) break;
      sent.add(s.id);
      localStorage.setItem(SENT_SAMPLES_KEY, JSON.stringify([...sent]));
      n++;
    }
  } catch (e) {
    console.error(e);
  } finally {
    samplesRunning = false;
  }
  return n;
}

async function pump() {
  if (busy) return;
  busy = true;
  try {
    while (queue.length) {
      const item = queue[0];
      const ok = await post(item.kind, item.data, await item.image);
      if (ok || ++item.tries >= 3) queue.shift();
      else await new Promise((r) => setTimeout(r, 5000));
    }
  } finally {
    busy = false;
  }
}
