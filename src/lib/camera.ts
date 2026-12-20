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

type FrameVideo = HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number; cancelVideoFrameCallback?: (id: number) => void };

/**
 * Notices a camera picture that no longer changes. iOS Safari mutes the
 * camera while it speaks (the caller) or after an interruption, and the
 * video then shows the same old picture forever without any error. A muted
 * or ended track, or no new video frame for a while, counts as frozen.
 */
export class CameraWatch {
  private lastFrame = performance.now();
  private framesSeen = 0;
  private mutedSince: number | null = null;
  private lastTime = -1;
  private lastTimeAt = performance.now();
  private handle: number | null = null;
  private stopped = false;

  constructor(private video: HTMLVideoElement, private stream: MediaStream) {
    const v = video as FrameVideo;
    if (v.requestVideoFrameCallback) {
      const onFrame = () => {
        if (this.stopped) return;
        this.lastFrame = performance.now();
        this.framesSeen++;
        this.handle = v.requestVideoFrameCallback!(onFrame);
      };
      this.handle = v.requestVideoFrameCallback(onFrame);
    }
  }

  /** Why the picture counts as frozen right now, or null while it is fine. */
  stale(): string | null {
    const now = performance.now();
    const track = this.stream.getVideoTracks()[0];
    if (!track || track.readyState === "ended") return "Kamera beendet";
    if (track.muted) {
      this.mutedSince ??= now;
      if (now - this.mutedSince > 1000) return "Kamera stumm geschaltet";
    } else this.mutedSince = null;
    // A paused video is played again by the station first.
    if (this.video.paused) {
      return now - this.lastFrame > 4000 ? "Video angehalten" : null;
    }
    if (this.framesSeen > 3) {
      if (now - this.lastFrame > 2000) return "keine neuen Bilder";
    } else {
      const t = this.video.currentTime;
      if (t !== this.lastTime) {
        this.lastTime = t;
        this.lastTimeAt = now;
      } else if (now - this.lastTimeAt > 2500) return "keine neuen Bilder";
    }
    return null;
  }

  stop() {
    this.stopped = true;
    const v = this.video as FrameVideo;
    if (this.handle !== null) v.cancelVideoFrameCallback?.(this.handle);
  }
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
