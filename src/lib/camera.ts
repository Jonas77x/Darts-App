import type { RGBAImage } from "@/vision/image";

/** Rear camera, as large as the phone offers (scoring needs detail). A zoom is set again when given. */
export async function startCamera(video: HTMLVideoElement, deviceId?: string, zoom?: number): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("Kamera nicht verfügbar. Die Seite muss über https geöffnet werden (in Safari, nicht in einer anderen App).");
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: deviceId
      ? { deviceId: { exact: deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } }
      : { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } },
  });
  video.srcObject = stream;
  video.setAttribute("playsinline", "true");
  video.muted = true;
  await video.play();
  await new Promise<void>((resolve) => {
    if (video.videoWidth > 0) return resolve();
    video.onloadedmetadata = () => resolve();
  });
  if (zoom && zoom !== 1) await setZoom(stream, zoom);
  return stream;
}

/** Milliseconds since the page opened (for watchdogs, not for rendering). */
export const clockMs = () => performance.now();

export type ZoomRange = { min: number; max: number; step: number; value: number };

/** The largest picture the phone says it can deliver (null if the browser does not tell). */
export function largestPicture(stream: MediaStream | null): [number, number] | null {
  const track = stream?.getVideoTracks()[0];
  const caps = track?.getCapabilities?.();
  return caps?.width?.max && caps.height?.max ? [caps.width.max, caps.height.max] : null;
}

type ZoomCaps = { zoom?: { min: number; max: number; step?: number } };
type ZoomTrack = Omit<MediaStreamTrack, "getCapabilities"> & { getCapabilities?: () => ZoomCaps };

/** The camera's zoom, if the browser lets the page set it (not every iPhone/iOS does). */
export function zoomRange(stream: MediaStream | null): ZoomRange | null {
  const track = stream?.getVideoTracks()[0] as ZoomTrack | undefined;
  if (!track?.getCapabilities) return null;
  try {
    const z = track.getCapabilities().zoom;
    if (!z || !(z.max > z.min)) return null;
    const value = (track.getSettings() as MediaTrackSettings & { zoom?: number }).zoom ?? z.min;
    return { min: z.min, max: z.max, step: z.step || 0.1, value };
  } catch {
    return null;
  }
}

/** Zoom the camera in (or out). Returns the zoom now set, or null if the camera cannot zoom. */
export async function setZoom(stream: MediaStream | null, zoom: number): Promise<number | null> {
  const range = zoomRange(stream);
  const track = stream?.getVideoTracks()[0];
  if (!range || !track) return null;
  const z = Math.min(range.max, Math.max(range.min, Math.round(zoom / range.step) * range.step));
  try {
    await track.applyConstraints({ advanced: [{ zoom: z } as MediaTrackConstraintSet] });
    return z;
  } catch {
    return null;
  }
}

/**
 * Notices a camera picture that no longer changes. iOS Safari mutes the
 * camera while it speaks (the caller) or after an interruption, and the
 * video then shows the same old picture forever without any error. The
 * watch looks at the picture itself: a real camera always has a little
 * noise, so a small sample that stays exactly the same means it hangs.
 * (Video-frame callbacks are not used: Safari stops them as soon as the
 * video is scrolled out of view, although the camera runs on.)
 */
export class CameraWatch {
  private canvas = document.createElement("canvas");
  private ctx: CanvasRenderingContext2D | null;
  private lastPrint: number | null = null;
  private sameSince: number | null = null;
  private pausedSince: number | null = null;

  constructor(private video: HTMLVideoElement, private stream: MediaStream) {
    this.canvas.width = 96;
    this.canvas.height = 72;
    this.ctx = this.canvas.getContext("2d", { willReadFrequently: true });
  }

  private print(): number | null {
    if (!this.ctx || this.video.readyState < 2 || this.video.videoWidth === 0) return null;
    this.ctx.drawImage(this.video, 0, 0, this.canvas.width, this.canvas.height);
    const d = this.ctx.getImageData(0, 0, this.canvas.width, this.canvas.height).data;
    let h = 0;
    for (let i = 0; i < d.length; i++) if ((i & 3) !== 3) h = (h * 31 + d[i]) | 0;
    return h;
  }

  /** Why the picture counts as frozen right now, or null while it is fine. Call it about twice a second. */
  stale(): string | null {
    const now = performance.now();
    const track = this.stream.getVideoTracks()[0];
    if (!track || track.readyState === "ended") return "Kamera beendet";
    if (this.video.paused) {
      // the station plays it again; only if that keeps failing
      this.pausedSince ??= now;
      return now - this.pausedSince > 4000 ? "Video angehalten" : null;
    }
    this.pausedSince = null;
    const p = this.print();
    if (p === null) return null;
    if (p !== this.lastPrint) {
      this.lastPrint = p;
      this.sameSince = null;
      return null;
    }
    this.sameSince ??= now;
    const same = now - this.sameSince;
    if (track.muted && same > 1000) return "Kamera stumm geschaltet";
    if (same > 4000) return "immer dasselbe Bild";
    return null;
  }

  stop() {}
}

export function stopCamera(stream: MediaStream | null) {
  stream?.getTracks().forEach((t) => t.stop());
}

export async function listCameras(): Promise<MediaDeviceInfo[]> {
  const all = await navigator.mediaDevices.enumerateDevices();
  return all.filter((d) => d.kind === "videoinput");
}

/** Grab the current video frame, optionally scaled down. */
export class FrameGrabber {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;

  constructor() {
    // A normal canvas: Safari does not reliably draw video frames into an OffscreenCanvas.
    this.canvas = document.createElement("canvas");
    const ctx = this.canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Canvas nicht verfügbar");
    this.ctx = ctx;
  }

  grab(video: HTMLVideoElement, width = video.videoWidth, height = video.videoHeight): RGBAImage {
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    this.ctx.drawImage(video, 0, 0, width, height);
    const d = this.ctx.getImageData(0, 0, width, height);
    return { width, height, data: d.data };
  }
}

/** Encode (a crop of) an RGBA image as JPEG. */
export async function toJpeg(img: RGBAImage, crop?: { x: number; y: number; w: number; h: number }, maxSide = 1024, quality = 0.88): Promise<{ blob: Blob; scale: number; crop: { x: number; y: number; w: number; h: number } }> {
  const c = crop ?? { x: 0, y: 0, w: img.width, h: img.height };
  const scale = Math.min(1, maxSide / Math.max(c.w, c.h));
  const src = document.createElement("canvas");
  src.width = img.width;
  src.height = img.height;
  src.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  const out = document.createElement("canvas");
  out.width = Math.round(c.w * scale);
  out.height = Math.round(c.h * scale);
  out.getContext("2d")!.drawImage(src, c.x, c.y, c.w, c.h, 0, 0, out.width, out.height);
  const blob = await new Promise<Blob>((resolve, reject) => out.toBlob((b) => (b ? resolve(b) : reject(new Error("JPEG fehlgeschlagen"))), "image/jpeg", quality));
  return { blob, scale, crop: c };
}

/** Keep the screen on while the station runs (iOS 16.4+). */
export async function keepAwake(): Promise<{ release: () => void } | null> {
  try {
    const nav = navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } };
    if (!nav.wakeLock) return null;
    const lock = await nav.wakeLock.request("screen");
    return { release: () => void lock.release() };
  } catch {
    return null;
  }
}
