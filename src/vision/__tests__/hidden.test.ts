import { describe, expect, it } from "vitest";
import { calibrationBoardPoints } from "../board";
import { boardToCanonical, calibrate, DEFAULT_VIEW, pxPerMm } from "../calibration";
import { createImage, type RGBAImage } from "../image";
import { StationPipeline } from "../pipeline";
import { TIP_CROP } from "../tipModel";
import { fieldChoices, waitsForPull, type TrackedDart, type TrackerEvent } from "../tracker";

const SIZE = DEFAULT_VIEW.size;
const K = pxPerMm(DEFAULT_VIEW);

/** Paints a bar in the 20, from `from` to `to` mm above the bull. */
function bar(img: RGBAImage, from: number, to: number, halfWidth: number, colour: number): void {
  for (let y = Math.round(SIZE / 2 - to * K); y < Math.round(SIZE / 2 - from * K); y++)
    for (let x = SIZE / 2 - Math.round(halfWidth * K); x < SIZE / 2 + Math.round(halfWidth * K); x++) img.data.fill(colour, (y * SIZE + x) * 4, (y * SIZE + x) * 4 + 3);
}

/** A dart in the single 20 whose flight covers the point of another one in the treble 20 (seen from below). */
function picture(front: boolean, behind: boolean): RGBAImage {
  const img = createImage(SIZE, SIZE);
  img.data.fill(200);
  for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
  if (behind) bar(img, 103, 200, 4, 60);
  if (front) {
    bar(img, 40, 90, 3, 20);
    bar(img, 90, 130, 14, 120);
  }
  return img;
}

/** Stands in for the tip model: the lower end of what changed, as sure as the test says. */
function fakeModel() {
  const model = {
    logit: 3,
    run: async (input: Float32Array) => {
      const n = TIP_CROP * TIP_CROP;
      const out = new Float32Array((3 * n) / 4).fill(-10, 0, n / 4);
      for (let v = TIP_CROP - 1; v >= 0; v--) {
        const row = [...Array(TIP_CROP).keys()].filter((u) => Math.abs(input[6 * n + v * TIP_CROP + u]) > 0.1);
        if (row.length < 4) continue;
        out[(v >> 1) * (TIP_CROP / 2) + (row[row.length >> 1] >> 1)] = model.logit;
        break;
      }
      return out;
    },
  };
  return model;
}

/** The pixels of a dart that ends at the bull and looks this long (mm). */
const lengthOf = (mm: number) => Int32Array.from({ length: Math.round(mm * K) }, (_, i) => (SIZE / 2 - 1 - i) * SIZE + SIZE / 2);

/** Two darts thrown, the point of the second one behind the flight of the first. */
async function twoDarts(lengths: number[] = []) {
  const model = fakeModel();
  const cal = calibrate(calibrationBoardPoints().map((p) => boardToCanonical(DEFAULT_VIEW, p)), SIZE, SIZE);
  const p = new StationPipeline({ ...cal, cameraFoot: { x: 0, y: -400 } });
  p.stabilize = false;
  p.tipModel = model.run;
  p.resetEmpty(picture(false, false));
  for (const l of lengths) p.tracker.learnLength({ tip: { x: 0, y: 0 }, pixels: lengthOf(l) } as TrackedDart);
  await p.settleRefined(picture(true, false), 5000);
  model.logit = -0.2;
  await p.settleRefined(picture(true, true), 10000);
  model.logit = 3;
  return { p, labels: () => p.tracker.visit.darts.map((d) => d.score.label) };
}
const updates = (events: TrackerEvent[]) => events.flatMap((e) => (e.type === "dart-updated" ? [`${e.before.label} > ${e.dart.score.label}${e.uncovered ? " uncovered" : ""}`] : []));

describe("a point hidden behind another dart", () => {
  it("waits instead of asking, and measures again once the dart in front is pulled", async () => {
    const { p, labels } = await twoDarts();
    const [front, behind] = p.tracker.visit.darts;
    expect(labels()).toEqual(["20", "20"]);
    expect(waitsForPull(front)).toBe(false);
    expect(behind.hiddenBy).toEqual([front.id]);
    expect(p.waiting).toBe(true);
    expect(fieldChoices(behind)).toEqual([]);

    const { events } = await p.settleRefined(picture(false, true), 15000);
    expect(updates(events)).toEqual(["20 > T20 uncovered"]);
    expect(labels()).toEqual(["20", "T20"]);
    expect(p.waiting).toBe(false);

    const { events: done } = await p.settleRefined(picture(false, false), 20000);
    expect(done.some((e) => e.type === "visit-done")).toBe(true);
    expect(p.tracker.history[0].darts.map((d) => d.score.label)).toEqual(["20", "T20", "0"]);
  });

  it("sees it between two still pictures too, but only believes two looks that agree", async () => {
    const { p, labels } = await twoDarts();
    expect(await p.peek(picture(true, true))).toEqual([]);
    expect(await p.peek(picture(false, true))).toEqual([]);
    expect(labels()).toEqual(["20", "20"]);
    expect(updates(await p.peek(picture(false, true)))).toEqual(["20 > T20 uncovered"]);
    // looking changed nothing else: the pull is noticed as always, and no dart is added
    const { events } = await p.settleRefined(picture(false, true), 15000);
    expect(events.map((e) => e.type)).toEqual(["pulling", "dart-removed"]);
    expect(labels()).toEqual(["20", "T20"]);
  });

  it("does not take a hand for the pulled dart", async () => {
    const { p } = await twoDarts();
    const hand = picture(false, true);
    bar(hand, -200, 120, 60, 150);
    for (let i = 0; i < 3; i++) expect(await p.peek(hand)).toEqual([]);
    expect(p.waiting).toBe(true);
  });

  it("knows the fields it can be in if all darts were pulled at once", async () => {
    const { p } = await twoDarts();
    const { events } = await p.settleRefined(picture(false, false), 15000);
    expect(events.some((e) => e.type === "visit-done")).toBe(true);
    const behind = p.tracker.history[0].darts[1];
    expect(waitsForPull(behind)).toBe(false);
    // the point can only be behind the other dart: these are the fields there
    expect(fieldChoices(behind).map((c) => c.score.label)).toEqual(["20", "T20"]);
  });

  it("guesses the point from the usual length of a dart if it is never seen", async () => {
    const { p } = await twoDarts([100, 97, 103]);
    // seen from 200 down to 130 mm, the rest is behind the other flight: the point is at about 105
    const behind = p.tracker.visit.darts[1];
    expect(behind.score.label).toBe("T20");
    expect(behind.tip!.y).toBeGreaterThan(100);
    expect(behind.tip!.y).toBeLessThan(107);
    await p.settleRefined(picture(false, false), 15000);
    expect(p.tracker.history[0].darts.map((d) => d.score.label)).toEqual(["20", "T20", "0"]);
  });

  it("still believes its eyes when the dart in front is pulled first", async () => {
    // much longer darts than this one: the guess is far off, the look corrects it
    const { p, labels } = await twoDarts([150, 150, 150]);
    expect(labels()).not.toEqual(["20", "T20"]);
    await p.settleRefined(picture(false, true), 15000);
    expect(labels()).toEqual(["20", "T20"]);
  });
});
