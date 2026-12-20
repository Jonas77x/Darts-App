import { describe, expect, it } from "vitest";
import { MISS, parseScore } from "@/vision/board";
import { practice501 } from "../practice";

const v = (...l: string[]) => l.map((s) => (s === "0" ? MISS : parseScore(s)!));

describe("solo 501 at the station", () => {
  it("counts down and suggests a checkout", () => {
    const p = practice501([v("T20", "T20", "T20"), v("T20", "T20", "T20")], v("T20"));
    expect(p.remaining).toBe(81);
    expect(p.dartsLeft).toBe(2);
    expect(p.checkout).not.toBeNull();
    expect(p.darts).toBe(7);
  });

  it("ends the leg on a double and starts the next one", () => {
    const leg = [v("T20", "T20", "T20"), v("T20", "T20", "T20"), v("T20", "T19", "D12")];
    const p = practice501([...leg, v("20", "20", "20")], []);
    expect(p.done).toEqual([{ darts: 9, scored: 501, checkout: 141 }]);
    expect(p.remaining).toBe(441);
  });

  it("shows a checkout in the open visit", () => {
    const p = practice501([v("T20", "T20", "T20"), v("T20", "T20", "T20")], v("T20", "T19", "D12"));
    expect(p.won).toEqual({ darts: 9, scored: 501, checkout: 141 });
    expect(p.remaining).toBe(0);
  });

  it("busts without a double or when overshooting", () => {
    const base = [v("T20", "T20", "T20"), v("T20", "T20", "T20"), v("T20", "T20", "0")];
    // 21 left: single 21 impossible, 20 then 1 left = bust
    const p = practice501(base, v("20"));
    expect(p.bust).toBe(true);
    expect(p.remaining).toBe(21);
    const q = practice501([...base, v("20", "0", "0")], []);
    expect(q.remaining).toBe(21);
  });
});
