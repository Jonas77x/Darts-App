/** Records the camera stream to a video file, for sending a test clip to the developer. */
export type TestRecording = { stop: () => void };

export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export function recordTestVideo(stream: MediaStream, maxSeconds: number, onDone: (ok: boolean) => void): TestRecording | null {
  if (typeof MediaRecorder === "undefined") return null;
  const types = ["video/mp4", "video/webm;codecs=vp9", "video/webm"];
  const mimeType = types.find((t) => MediaRecorder.isTypeSupported?.(t));
  let rec: MediaRecorder;
  try {
    rec = new MediaRecorder(stream, mimeType ? { mimeType, videoBitsPerSecond: 8_000_000 } : undefined);
  } catch {
    return null;
  }
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => {
    if (e.data.size) chunks.push(e.data);
  };
  const timer = window.setTimeout(() => rec.state !== "inactive" && rec.stop(), maxSeconds * 1000);
  rec.onstop = () => {
    window.clearTimeout(timer);
    if (!chunks.length) return onDone(false);
    const type = rec.mimeType || mimeType || "video/mp4";
    const blob = new Blob(chunks, { type });
    const ext = type.includes("webm") ? "webm" : "mp4";
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
    saveBlob(blob, `darts-testvideo-${stamp}.${ext}`);
    onDone(true);
  };
  rec.start(1000);
  return { stop: () => rec.state !== "inactive" && rec.stop() };
}
