import { describe, expect, it } from "vitest";
import { matchReport } from "../report";
import { emptyStats } from "../stats";

describe("match report", () => {
  it("names both players and is stable for the same game", () => {
    const a = { ...emptyStats(), darts: 30, points: 501, checkouts: 1, checkoutAttempts: 2, highestFinish: 121, legsWon: 3 };
    const b = { ...emptyStats(), darts: 30, points: 300, checkouts: 1, checkoutAttempts: 8, busts: 1 };
    const input = { seed: "g1", names: ["Jonas", "Max"], winner: 0, score: [3, 1], stats: [a, b], start: 501 };
    const text = matchReport(input);
    expect(text).toContain("Jonas");
    expect(text).toContain("Max");
    expect(text).toContain("3:1");
    expect(matchReport(input)).toBe(text);
  });

  it("teases missed doubles", () => {
    const a = { ...emptyStats(), darts: 20, points: 501, checkouts: 1, checkoutAttempts: 1 };
    const b = { ...emptyStats(), darts: 20, points: 400, checkouts: 0, checkoutAttempts: 9 };
    expect(matchReport({ seed: "x", names: ["A", "B"], winner: 0, score: [1, 0], stats: [a, b], start: 501 })).toMatch(/Doppel/);
  });

  it("mentions a short leg only for 501, and not always in the same words", () => {
    const a = { ...emptyStats(), darts: 12, points: 501, checkouts: 1, checkoutAttempts: 1, bestLeg: 12 };
    const b = { ...emptyStats(), darts: 12, points: 300 };
    const text = (seed: string, start: number) => matchReport({ seed, names: ["A", "B"], winner: 0, score: [1, 0], stats: [a, b], start });
    expect(text("x", 301)).not.toMatch(/Bestes Leg/);
    const lines = new Set(Array.from({ length: 40 }, (_, i) => text(`game${i}`, 501).split("Bestes Leg:")[1]));
    expect(lines.has(undefined as unknown as string)).toBe(false);
    expect(lines.size).toBe(4);
  });
});
