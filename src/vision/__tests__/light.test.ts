import { describe, expect, it } from "vitest";
import { boardToCanonical, DEFAULT_VIEW, pxPerMm } from "../calibration";
import { createImage, type RGBAImage } from "../image";
import { SAME_EDGES, sameEdges } from "../light";
import { DartTracker, type TrackerEvent } from "../tracker";

const SIZE = DEFAULT_VIEW.size;
const K = pxPerMm(DEFAULT_VIEW);
/** The shiny clip of the number ring beside the 19. */
const CLIP = { x: -30, y: -212 };

type Box = { x: number; y: number; w: number; h: number; colour: number };
const paint = (img: RGBAImage, b: Box) => {
  const c = boardToCanonical(DEFAULT_VIEW, b);
  for (let y = Math.round(c.y - (b.h * K) / 2); y < c.y + (b.h * K) / 2; y++)
    for (let x = Math.round(c.x - (b.w * K) / 2); x < c.x + (b.w * K) / 2; x++) img.data.fill(b.colour, (y * SIZE + x) * 4, (y * SIZE + x) * 4 + 3);
};

/** A board with the clip in dim or bright light, and whatever sticks in it. */
function picture(flare: boolean, ...things: Box[]): RGBAImage {
  const img = createImage(SIZE, SIZE);
  for (let i = 0; i < SIZE * SIZE; i++) {
    // grey with a little texture that never changes
    img.data.fill(90 + ((i * 7919) % 5), i * 4, i * 4 + 3);
    img.data[i * 4 + 3] = 255;
  }
  const light = flare ? 2 : 1;
  paint(img, { ...CLIP, w: 16, h: 12, colour: 60 });
  paint(img, { ...CLIP, w: 12, h: 8, colour: 100 * light });
  paint(img, { ...CLIP, w: 5, h: 4, colour: 125 * light });
  for (const t of things) paint(img, t);
  return img;
}
const dart: Box = { x: 0, y: 150, w: 8, h: 90, colour: 20 };

const tracker = () => {
  const t = new DartTracker({ view: DEFAULT_VIEW, cameraFoot: { x: 0, y: -400 } });
  t.reset(picture(false));
  return t;
};
const names = (events: TrackerEvent[]) => events.map((e) => e.type);

describe("light on the board", () => {
  it("tells a flare from a new thing", () => {
    const at = boardToCanonical(DEFAULT_VIEW, CLIP);
    const spot = Int32Array.from({ length: 800 }, (_, i) => (Math.round(at.y) - 20 + ((i / 20) | 0)) * SIZE + Math.round(at.x) - 10 + (i % 20));
    expect(sameEdges(picture(false), picture(true), spot)).toBeGreaterThan(SAME_EDGES);
    expect(sameEdges(picture(false), picture(false, { ...CLIP, w: 6, h: 30, colour: 220 }), spot)).toBeLessThan(0.6);
    // a plain surface says nothing
    expect(sameEdges(picture(false), picture(false), Int32Array.from({ length: 50 }, (_, i) => 200 * SIZE + 200 + i))).toBe(0);
  });

  it("does not count a clip that flares up as a dart, again and again", () => {
    const t = tracker();
    for (const flare of [true, false, true, true]) expect(names(t.process(picture(flare)))).toEqual([]);
    // the next real dart is the first one
    expect(names(t.process(picture(false, dart)))).toEqual(["dart"]);
    expect(names(t.process(picture(true, dart)))).toEqual([]);
    expect(t.visit.darts.map((d) => d.score.label)).toEqual(["T20"]);
  });

  it("still sees a dart that lands on the clip", () => {
    const t = tracker();
    expect(names(t.process(picture(true, { ...CLIP, y: CLIP.y + 25, w: 8, h: 60, colour: 230 })))).toEqual(["dart"]);
  });

  it("ends the visit although the clip is bright now", () => {
    const t = tracker();
    t.process(picture(false, dart));
    const events = t.process(picture(true));
    expect(names(events)).toEqual(["pulling", "dart-removed", "visit-done"]);
  });
});

describe("a dart whose neighbour is pulled", () => {
  // both darts lean the same way, one above the other as seen from below
  const upper: Box = { x: 0, y: 160, w: 8, h: 70, colour: 20 };
  const flight: Box = { x: 0, y: 112, w: 40, h: 34, colour: 230 };

  it("gets the rest of its point when the other dart covered it", () => {
    const t = tracker();
    // its point really ends at 103 mm, behind the flight
    t.process(picture(false, flight));
    t.process(picture(false, { ...upper, y: 149, h: 92 }, flight));
    const before = t.visit.darts[1].tip!.y;
    expect(names(t.process(picture(false, { ...upper, y: 149, h: 92 })))).toContain("dart-updated");
    expect(before).toBeGreaterThan(118);
    expect(t.visit.darts[1].tip!.y).toBeLessThan(110);
  });

  it("stays where it is when the other dart was somewhere else", () => {
    const t = tracker();
    const far: Box = { x: 90, y: -60, w: 8, h: 70, colour: 20 };
    t.process(picture(false, upper));
    t.process(picture(false, upper, far));
    const before = t.visit.darts[0].tip!.y;
    // something changed in front of it meanwhile, but no dart was pulled there
    const events = t.process(picture(false, upper, { ...upper, y: 105, h: 30, w: 3, colour: 130 }));
    expect(names(events)).toContain("dart-removed");
    expect(names(events)).not.toContain("dart-updated");
    expect(t.visit.darts[0].tip!.y).toBe(before);
  });
});
