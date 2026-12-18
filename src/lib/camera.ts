import type { RGBAImage } from "@/vision/image";

/** Rear camera, as large as the phone offers (scoring needs detail). */
export async function startCamera(video: HTMLVideoElement, deviceId?: string): Promise<MediaStream> {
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
  return stream;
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
  private canvas: HTMLCanvasElement | OffscreenCanvas;
  private ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

  constructor() {
    this.canvas = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(1, 1) : document.createElement("canvas");
    const ctx = this.canvas.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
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
