import { describe, expect, it } from "vitest";
import { DEFAULT_VIEW } from "../calibration";
import { createImage } from "../image";
import { refineNewDarts } from "../pipeline";
import { DartTracker, fieldChoices } from "../tracker";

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
  return { tracker, dart: events.flatMap((e) => (e.type === "dart" ? [e.dart] : []))[0] };
}

describe("unsure darts", () => {
  it("asks to check a dart when the model is not sure, even far from a wire", async () => {
    const { dart: sure } = await throwDart(3);
    const { dart: unsure } = await throwDart(-0.5);
    expect(unsure.tip).toEqual(sure.tip);
    expect(sure.uncertain).toBe(false);
    expect(unsure.uncertain).toBe(true);
  });

  it("offers fields only for unsure darts, and one tap settles it", async () => {
    expect(fieldChoices((await throwDart(3)).dart)).toEqual([]);
    const { tracker, dart } = await throwDart(-0.5);
    // put it next to the treble wire, as the model would
    tracker.refineDart(dart.id, { x: 0, y: 97 }, true);
    const choices = fieldChoices(dart);
    expect(choices.map((c) => c.score.label)).toEqual(["20", "T20"]);

    // the station was right: no correction, no more question
    tracker.pickField(dart.id, choices[0]);
    expect(dart).toMatchObject({ corrected: false, picked: true, uncertain: false });
    expect(fieldChoices(dart)).toEqual([]);
  });

  it("counts another field as a correction", async () => {
    const { tracker, dart } = await throwDart(-0.5);
    tracker.refineDart(dart.id, { x: 0, y: 97 }, true);
    tracker.pickField(dart.id, fieldChoices(dart)[1]);
    expect(dart).toMatchObject({ corrected: true, picked: true, uncertain: false });
    expect(dart.score.label).toBe("T20");
    expect(tracker.refineDart(dart.id, { x: 50, y: 0 })).toBeNull();
    expect(dart.score.label).toBe("T20");
  });
});
