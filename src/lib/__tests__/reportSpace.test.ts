import { describe, expect, it } from "vitest";
import { leastNeeded, ReportSpace } from "../reportSpace";

const clear = { darts: [1, 2, 3].map(() => ({ source: "auto", corrected: false, uncertain: false })) };
const min = 60_000;

describe("what the stations send", () => {
  it("sends every dart with its picture", () => {
    const s = new ReportSpace();
    for (let i = 0; i < 50; i++) expect(s.wantsPicture("dart", { score: "20" }, i)).toBe(true);
  });

  it("sends the picture of a visit when something was unclear, else one in ten", () => {
    const s = new ReportSpace();
    expect(Array.from({ length: 20 }, () => s.wantsPicture("visit", clear, 0)).filter(Boolean)).toHaveLength(2);
    const [a, b, c] = clear.darts;
    expect(s.wantsPicture("visit", { darts: [a, b, { ...c, uncertain: true }] }, 0)).toBe(true);
    expect(s.wantsPicture("visit", { darts: [a, { ...b, corrected: true }, c] }, 0)).toBe(true);
    expect(s.wantsPicture("visit", { darts: [a, b, { ...c, source: "manual" }] }, 0)).toBe(true);
    expect(s.wantsPicture("visit", { darts: [a, b] }, 0)).toBe(true);
  });

  it("sends the camera picture at the start and then every ten minutes", () => {
    const s = new ReportSpace();
    expect(s.wantsPicture("camera", { why: "Start" }, 0)).toBe(true);
    const sent = Array.from({ length: 30 }, (_, i) => s.wantsPicture("camera", { why: "regelmäßig" }, (i + 1) * min));
    expect(sent.filter(Boolean)).toHaveLength(3);
  });

  it("does not flood the server while the phone keeps moving", () => {
    const s = new ReportSpace();
    const sent = Array.from({ length: 60 }, (_, i) => s.wantsPicture("camera", { why: "neu ausgerichtet" }, i * 5000));
    expect(sent.filter(Boolean)).toHaveLength(3);
  });

  it("sends the whole picture of a dart the camera missed", () => {
    const s = new ReportSpace();
    expect(s.wantsPicture("correction", { oldTip: null, to: "T20" }, 0)).toBe(true);
    expect(s.wantsPicture("correction", { oldTip: { x: 1, y: 2 }, to: "T20" }, 0)).toBe(false);
  });

  it("keeps the darts when too many reports wait", () => {
    expect(leastNeeded(["dart", "dart", "visit", "log"])).toBe(2);
    expect(leastNeeded(["dart", "dart"])).toBe(0);
  });
});
