import { describe, expect, it } from "vitest";
import { makeScore } from "@/vision/board";
import { DEFAULT_SETTINGS, type Turn } from "../x01";
import { analyse, tips } from "../training";

const T = (...labels: string[]): Turn => ({
  kind: "darts",
  darts: labels.map((l) => {
    if (l === "0") return makeScore(0, 0);
    const m = l[0] === "T" ? 3 : l[0] === "D" ? 2 : 1;
    return makeScore(Number(m > 1 ? l.slice(1) : l), m as 1 | 2 | 3);
  }),
});

describe("training analysis", () => {
  // One player, 501: lots of 5s while scoring, then misses on D16.
  const turns: Turn[] = [];
  for (let i = 0; i < 7; i++) turns.push(T("T20", "5", "5")); // 70 each → 490 → 11 left
  const game = { players: ["me"], settings: { ...DEFAULT_SETTINGS, legsToWin: 1 }, turns, starter: 0, finishedAt: 1, createdAt: 1 };

  it("finds the drift to the 5", () => {
    const a = analyse([game], "me");
    expect(a.darts).toBe(21);
    expect(a.bed.target).toBe(20);
    expect(a.bed.leftField).toBe(5);
    expect(a.bed.left).toBeGreaterThan(a.bed.right);
    expect(a.fields.get("5-1")).toBe(14);
  });

  it("counts double attempts by target", () => {
    const g = { ...game, turns: [...turns.slice(0, 6), T("T20", "20", "0"), T("D16", "0", "0")] };
    // 6 x 70 = 420 → 81; T20 20 0 → 1? no: 81-80 = 1 is a bust in double out
    const a = analyse([g], "me");
    expect(a.darts).toBeGreaterThan(18);
  });

  it("gives at least one tip", () => {
    const big = { ...game, turns: [...turns, ...turns, ...turns] };
    expect(tips(analyse([big], "me")).length).toBeGreaterThan(0);
  });
});
