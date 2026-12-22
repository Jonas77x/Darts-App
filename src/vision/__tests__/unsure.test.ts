import { describe, expect, it } from "vitest";
import { DEFAULT_VIEW } from "../calibration";
import { createImage } from "../image";
import { refineNewDarts } from "../pipeline";
import { DartTracker } from "../tracker";

/** The model's answer: one peak in the middle of the window with the given strength. */
const answer = (logit: number) => async () => {
  const out = new Float32Array(3 * 128 * 128);
  out.fill(-10, 0, 128 * 128);
  out[64 * 128 + 64] = logit;
  return out;
};

async function throwDart(logit: number) {
  const empty = createImage(720, 720);
  empty.data.fill(200);
  const after = createImage(720, 720);
  after.data.set(empty.data);
  // a dark bar in the middle of the 2, far from every wire
  for (let y = 505; y < 515; y++) for (let x = 440; x < 500; x++) after.data.fill(20, (y * 720 + x) * 4, (y * 720 + x) * 4 + 3);
  const tracker = new DartTracker({ view: DEFAULT_VIEW, cameraFoot: { x: -460, y: 127 } });
  tracker.reset(empty);
  const { events } = await refineNewDarts(answer(logit), tracker, DEFAULT_VIEW, empty, after, tracker.process(after));
  return events.flatMap((e) => (e.type === "dart" ? [e.dart] : []));
}

describe("unsure darts", () => {
  it("asks to check a dart when the model is not sure, even far from a wire", async () => {
    const [sure] = await throwDart(3);
    const [unsure] = await throwDart(-0.5);
    expect(unsure.tip).toEqual(sure.tip);
    expect(sure.uncertain).toBe(false);
    expect(unsure.uncertain).toBe(true);
  });
});
