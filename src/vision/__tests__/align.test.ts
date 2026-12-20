import { readFileSync } from "node:fs";
import path from "node:path";
import jpeg from "jpeg-js";
import { describe, expect, it } from "vitest";
import { alignToReference } from "../align";
import { calibrate, canonicalToImageH, DEFAULT_VIEW } from "../calibration";
import { applyH, mul3, type Mat3 } from "../homography";
import { warpPerspective, type RGBAImage } from "../image";
import { StationPipeline } from "../pipeline";
import { DartTracker } from "../tracker";

const dir = path.join(import.meta.dirname, "fixtures", "seq000");
const seq = JSON.parse(readFileSync(path.join(dir, "sequence.json"), "utf8"));
const cal = calibrate(seq.calibration.map(([x, y]: number[]) => ({ x, y })), seq.width, seq.height);
const frame = (i: number): RGBAImage => {
  const raw = jpeg.decode(readFileSync(path.join(dir, seq.frames[i].file)), { useTArray: true });
  return { width: raw.width, height: raw.height, data: raw.data };
};

/** Small camera drift in canonical coordinates: shift, turn, tilt. */
function drift(t: number): Mat3 {
  const a = 0.004 * t;
  const c = 360;
  const R: Mat3 = [Math.cos(a), -Math.sin(a), c - c * Math.cos(a) + c * Math.sin(a), Math.sin(a), Math.cos(a), c - c * Math.sin(a) - c * Math.cos(a), 0, 0, 1];
  const T: Mat3 = [1, 0, 2.2 * t, 0, 1, -1.4 * t, 0.000004 * t, -0.000003 * t, 1];
  return mul3(T, R);
}

/** The full camera picture as it would look if the camera had drifted by D (canonical px). */
function drifted(img: RGBAImage, D: Mat3): RGBAImage {
  const H = canonicalToImageH(cal, DEFAULT_VIEW);
  // image -> canonical -> drift -> image
  const Hi = mul3(H, mul3(D, invert(H)));
  return warpPerspective(img, Hi, img.width, img.height);
}

function invert(m: Mat3): Mat3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return ([A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d] as Mat3).map((x) => x / det) as Mat3;
}

describe("camera drift", () => {
  it("finds the drift between the empty board and a later picture with a dart", () => {
    const H = canonicalToImageH(cal, DEFAULT_VIEW);
    const ref = warpPerspective(frame(0), H, 720, 720);
    const D = drift(1);
    const cur = warpPerspective(drifted(frame(1), D), H, 720, 720);
    const res = alignToReference(ref, cur);
    expect(res.ok).toBe(true);
    // the found homography should move board points like the true drift
    const Dinv = invert(D);
    let worst = 0;
    for (let a = 0; a < 360; a += 30)
      for (const r of [60, 200, 300]) {
        const p = { x: 360 + r * Math.cos((a * Math.PI) / 180), y: 360 + r * Math.sin((a * Math.PI) / 180) };
        const q = applyH(res.H, p);
        const t = applyH(Dinv, p);
        worst = Math.max(worst, Math.hypot(q.x - t.x, q.y - t.y));
      }
    expect(worst).toBeLessThan(0.5);
  });

  it("keeps scoring while the camera slowly drifts", async () => {
    const run = async (stabilize: boolean) => {
      const p = new StationPipeline(cal);
      p.stabilize = stabilize;
      p.resetEmpty(frame(0));
      p.settle(frame(0));
      const labels: string[] = [];
      for (let i = 1; i < seq.frames.length; i++) {
        const { events } = p.settle(drifted(frame(i), drift(i / 3)));
        for (const e of events) if (e.type === "visit-done") labels.push(e.visit.darts.map((d) => d.score.label).join(" "));
      }
      return labels;
    };
    const expected = seq.visits.map((v: { darts: { label: string }[] }) => v.darts.map((d) => d.label).join(" "));
    const steady = await run(true);
    expect(steady.length).toBe(expected.length);
    let same = 0;
    steady.forEach((v, i) => (same += v.split(" ").sort().join() === expected[i].split(" ").sort().join() ? 1 : 0));
    expect(same).toBeGreaterThanOrEqual(2);
  }, 60000);
});

describe("flicker", () => {
  it("forgets a 'dart' that is gone again in the next picture", () => {
    const H = canonicalToImageH(cal, DEFAULT_VIEW);
    const t = new DartTracker({ view: DEFAULT_VIEW, cameraFoot: cal.cameraFoot });
    const empty = warpPerspective(frame(0), H, 720, 720);
    t.reset(empty);
    const ev1 = t.process(warpPerspective(frame(1), H, 720, 720), 10000);
    expect(ev1.some((e) => e.type === "dart")).toBe(true);
    const ev2 = t.process(empty, 10400);
    expect(ev2.some((e) => e.type === "dart-retracted")).toBe(true);
    expect(ev2.some((e) => e.type === "pulling")).toBe(false);
    expect(t.visit.darts.length).toBe(0);
    expect(t.visit.phase).toBe("throwing");
  });

  it("still counts a pull when the dart was there for a while", () => {
    const H = canonicalToImageH(cal, DEFAULT_VIEW);
    const t = new DartTracker({ view: DEFAULT_VIEW, cameraFoot: cal.cameraFoot });
    const empty = warpPerspective(frame(0), H, 720, 720);
    t.reset(empty);
    t.process(warpPerspective(frame(1), H, 720, 720), 10000);
    const ev = t.process(empty, 14000);
    expect(ev.some((e) => e.type === "dart-retracted")).toBe(false);
    expect(ev.some((e) => e.type === "dart-removed")).toBe(true);
  });
});

describe("start with darts in the board", () => {
  it("learns the bare board once those darts are pulled and keeps scoring", () => {
    const H = canonicalToImageH(cal, DEFAULT_VIEW);
    const frames = seq.frames.map((_: unknown, i: number) => warpPerspective(frame(i), H, 720, 720));
    const expected = seq.visits.map((v: { darts: { label: string }[] }) => v.darts.map((d) => d.label).sort().join(" "));
    // the station starts while the first visit's darts are still in the board
    const start = seq.frames.findIndex((f: { kind: string }) => f.kind === "hand") - 1;
    const t = new DartTracker({ view: DEFAULT_VIEW, cameraFoot: cal.cameraFoot, ignoreShadows: true });
    t.reset(frames[start]);
    const got: string[] = [];
    let time = 0;
    for (let k = 1; k < frames.length * 3; k++) {
      for (const e of t.process(frames[(start + k) % frames.length], (time += 3000))) if (e.type === "visit-done") got.push(e.visit.darts.map((d) => d.score.label).sort().join(" "));
    }
    // the first (partial) visit cannot be right; after that it must go on scoring
    // (from a clean start the same frames give 6 of 9 visits right)
    expect(got.length).toBeGreaterThanOrEqual(7);
    expect(got.slice(1).filter((g) => expected.includes(g)).length).toBeGreaterThanOrEqual(4);
  }, 60000);
});

describe("phone knocked during play", () => {
  for (const [name, t] of [["a little", 6], ["a lot", 22]] as const) {
    it(`lines the picture up again when knocked ${name} and keeps the visit`, () => {
      const p = new StationPipeline(cal);
      p.resetEmpty(frame(0));
      const labels: string[] = [];
      let realigned = 0;
      for (let i = 1; i < seq.frames.length; i++) {
        // knocked right after the second dart of the first visit
        const img = i >= 3 ? drifted(frame(i), drift(t)) : frame(i);
        const { events } = p.settle(img, i * 3000);
        for (const e of events) {
          if (e.type === "visit-done") labels.push(e.visit.darts.map((d) => d.score.label).sort().join(" "));
          if (e.type === "camera-realigned") realigned++;
        }
      }
      const expected = seq.visits.map((v: { darts: { label: string }[] }) => v.darts.map((d) => d.label).sort().join(" "));
      expect(labels.length).toBe(expected.length);
      expect(labels.filter((l, i) => l === expected[i]).length).toBeGreaterThanOrEqual(2);
      expect(realigned).toBeGreaterThanOrEqual(1);
      expect(p.lastRecovery).toBe(t > 10 ? "search" : "wide");
    }, 60000);
  }
});
