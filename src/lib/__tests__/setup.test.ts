import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { calibrationBoardPoints, type Point } from "@/vision/board";

/** A phone camera that needs a moment for every zoom, in front of a board that is small in the wide picture. */
const cam = vi.hoisted(() => ({ zoom: 1.2, refuses: false, silent: false, set: [] as number[] }));
const W = 1080, H = 1920;
/** The four points of the board in the picture, at the zoom the camera has right now. */
const boardNow = (): Point[] => calibrationBoardPoints().map((p) => ({ x: W / 2 + p.x * 1.4 * cam.zoom, y: H / 2 - p.y * 1.4 * cam.zoom }));

vi.mock("../camera", () => ({
  CameraWatch: class {},
  FrameGrabber: class {
    grab = () => ({ width: W, height: H, data: new Uint8ClampedArray(4) });
  },
  clockMs: () => performance.now(),
  keepAwake: async () => null,
  largestPicture: () => null,
  startCamera: async () => ({}),
  stopCamera: () => {},
  zoomRange: () => ({ min: 0.5, max: 10, step: 0.1, value: cam.zoom }),
  setZoom: (_: unknown, z: number) =>
    new Promise<number | null>((done) =>
      setTimeout(() => {
        if (cam.silent) return;
        if (cam.refuses) return done(null);
        cam.zoom = Math.round(z * 10) / 10;
        cam.set.push(cam.zoom);
        done(cam.zoom);
      }, 100),
    ),
}));
vi.mock("../tipModelBrowser", () => ({ loadTipModel: async () => null }));
vi.mock("../trainingStore", () => ({ countSamples: async () => 0 }));
vi.mock("../trainingCapture", () => ({ saveVisitSample: () => {} }));
vi.mock("../stationUpload", () => ({ configureUpload: () => {}, sendDart: () => {}, sendLog: () => {}, sendReport: () => {} }));
vi.mock("@/vision/autocalib", () => ({ autoCalibrate: () => ({ points: boardNow(), quality: 1, checks: [] }), GOOD_QUALITY: 0.6, MIN_QUALITY: 0.3 }));
vi.mock("@/vision/snap", () => ({ refineBoard: (_: unknown, points: Point[]) => ({ points, ok: true, shift: 0, rest: 0.2 }) }));

async function setUp() {
  const { Detector } = await import("../detector");
  const d = new Detector();
  Object.assign(d.video, { videoWidth: W, videoHeight: H });
  const started: { points: Point[]; zoom: number }[] = [];
  d.acceptCalibration = (points) => {
    started.push({ points, zoom: cam.zoom });
    d.cancelSetup();
    (d as unknown as { set: (s: object) => void }).set({ phase: "live" });
  };
  d.openAutoSetup(false);
  await vi.advanceTimersByTimeAsync(20000);
  return started;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance"] });
  vi.advanceTimersByTime(60000);
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("document", { createElement: () => ({}), body: { append: () => {} } });
  Object.assign(cam, { zoom: 1.2, refuses: false, silent: false, set: [] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("setup without asking", () => {
  it("starts only when the zoom has come to rest", async () => {
    const started = await setUp();
    expect(started).toHaveLength(1);
    // zoomed in from the wide picture first, and nothing moved afterwards
    expect(cam.set[0]).toBe(0.5);
    expect(started[0].zoom).toBeGreaterThan(1);
    expect(started[0].zoom).toBe(cam.zoom);
    expect(started[0].points).toEqual(boardNow());
  });

  it.each(["refuses", "silent"] as const)("starts with the picture as it is when the camera does not zoom (%s)", async (how) => {
    cam[how] = true;
    const started = await setUp();
    expect(started).toHaveLength(1);
    expect(started[0].zoom).toBe(1.2);
  });
});
