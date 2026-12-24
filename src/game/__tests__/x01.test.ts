import { describe, expect, it } from "vitest";
import { parseScore } from "@/vision/board";
import { addDart, addTotal, correctDart, DEFAULT_SETTINGS, playMatch, turnEnd, undo, type Turn, type X01Settings } from "../x01";
import { checkoutLabel, nextDarts, suggestCheckout } from "../checkout";
import { average, checkoutRate, matchStats } from "../stats";
import { replay } from "../replay";

const d = (s: string) => parseScore(s)!;
const darts = (...l: string[]): Turn => ({ kind: "darts", darts: l.map(d) });
const s501: X01Settings = { ...DEFAULT_SETTINGS, legsToWin: 2 };

// A nine-darter: 180, 180, T20 T19 D12 (141).
const nine: Turn[] = [darts("T20", "T20", "T20"), darts("T20", "T20", "T20"), darts("T20", "T19", "D12")];

describe("X01", () => {
  it("alternates players and counts down", () => {
    const m = playMatch(s501, 2, [darts("T20", "20", "5"), darts("20", "20", "20")]);
    expect(m.remaining).toEqual([416, 441]);
    expect(m.current).toBe(0);
  });

  it("finishes a leg with a double and starts the next leg with the other player", () => {
    const turns: Turn[] = [nine[0], darts("1", "1", "1"), nine[1], darts("1", "1", "1"), nine[2]];
    const m = playMatch(s501, 2, turns);
    expect(m.legsTotal).toEqual([1, 0]);
    expect(m.legs).toHaveLength(2);
    expect(m.legs[1].starter).toBe(1);
    expect(m.current).toBe(1);
    expect(m.remaining).toEqual([501, 501]);
  });

  it("busts below zero, on 1 and when finishing without a double", () => {
    const base: Turn[] = [nine[0], darts("1", "1", "1"), nine[1], darts("1", "1", "1")]; // player 0 on 141
    const over = playMatch(s501, 2, [...base, darts("T20", "T20", "T20")]);
    expect(over.legs[0].turns.at(-1)!.bust).toBe(true);
    expect(over.remaining[0]).toBe(141);
    const one = playMatch(s501, 2, [...base, darts("T20", "T20", "20")]);
    expect(one.legs[0].turns.at(-1)!.bust).toBe(true);
    const single = playMatch(s501, 2, [...base, darts("T20", "T20", "T7")]);
    expect(single.legs[0].turns.at(-1)!.bust).toBe(true);
    expect(single.current).toBe(1);
  });

  it("allows a single out finish when set", () => {
    const s: X01Settings = { ...s501, out: "single", start: 60 };
    const m = playMatch(s, 2, [darts("20", "20", "20")]);
    expect(m.legsTotal[0]).toBe(1);
  });

  it("needs a double to start with double in", () => {
    const s: X01Settings = { ...s501, doubleIn: true };
    const m = playMatch(s, 2, [darts("T20", "D10", "20")]);
    expect(m.remaining[0]).toBe(501 - 40);
    expect(m.opened[0]).toBe(true);
    expect(m.opened[1]).toBe(false);
  });

  it("plays sets", () => {
    const s: X01Settings = { ...s501, setsToWin: 2, legsToWin: 1, start: 40 };
    const m = playMatch(s, 2, [darts("D20"), darts("D20"), darts("D20")]);
    // Set 1: p0 wins leg. Set 2: p1 starts and wins. Set 3: p0 starts and wins -> 2:1? No: sets to win 2.
    expect(m.sets).toEqual([2, 1]);
    expect(m.winner).toBe(0);
    expect(m.current).toBeNull();
  });

  it("adds darts one by one and undoes them", () => {
    let turns: Turn[] = [];
    for (const l of ["T20", "T20", "T20", "1"]) turns = addDart(playMatch(s501, 2, turns), turns, d(l));
    expect(turns).toHaveLength(2);
    let m = playMatch(s501, 2, turns);
    expect(m.current).toBe(1);
    expect(m.currentDarts.map((x) => x.label)).toEqual(["1"]);
    turns = undo(turns);
    m = playMatch(s501, 2, turns);
    expect(m.current).toBe(1);
    expect(m.currentDarts).toHaveLength(0);
    turns = undo(turns);
    expect((turns[0] as { darts: unknown[] }).darts).toHaveLength(2);
  });

  it("takes quick totals and lets a correction change the outcome", () => {
    let turns: Turn[] = [];
    turns = addTotal(playMatch(s501, 2, turns), turns, 100);
    expect(playMatch(s501, 2, turns).remaining[0]).toBe(401);
    const fixed = correctDart(nine, 2, 2, d("D10")); // 137 left -> bust? T20 T19 D10 = 137 != 141 -> 4 left, no bust
    const m = playMatch(s501, 1, fixed);
    expect(m.remaining[0]).toBe(4);
    expect(m.legsTotal[0]).toBe(0);
  });

  it("computes stats", () => {
    const turns: Turn[] = [nine[0], darts("20", "20", "20"), nine[1], darts("D1", "1", "1"), nine[2]];
    const st = matchStats(playMatch(s501, 2, turns));
    expect(average(st[0])).toBeCloseTo(167);
    expect(st[0].t180).toBe(2);
    expect(st[0].highestFinish).toBe(141);
    expect(st[0].bestLeg).toBe(9);
    expect(checkoutRate(st[0])).toBe(1);
    expect(st[1].darts).toBe(6);
  });
});

describe("Checkout", () => {
  it("suggests the classic finishes", () => {
    expect(checkoutLabel(170, 3)).toBe("T20 T20 Bull");
    expect(checkoutLabel(40, 3)).toBe("D20");
    expect(checkoutLabel(32, 1)).toBe("D16");
    expect(suggestCheckout(169, 3)).toBeNull();
    expect(suggestCheckout(1, 3)).toBeNull();
    expect(suggestCheckout(100, 1)).toBeNull();
  });

  it("follows the dartcoach.de chart", () => {
    expect(checkoutLabel(121, 3)).toBe("T20 T11 D14");
    expect(checkoutLabel(47, 3)).toBe("15 D16");
    expect(checkoutLabel(50, 3)).toBe("18 D16");
    expect(checkoutLabel(50, 1)).toBe("Bull");
    // Pros leave the best double, amateurs take the way where the fields next to it do not bust.
    const odd = (level: "pro" | "amateur") => [17, 19, 21, 27].map((r) => checkoutLabel(r, 2, "double", level));
    expect(odd("pro")).toEqual(["1 D8", "3 D8", "5 D8", "11 D8"]);
    expect(odd("amateur")).toEqual(["9 D4", "11 D4", "13 D4", "19 D4"]);
    expect(checkoutLabel(121, 3, "double", "amateur")).toBe("T20 T11 D14");
    expect(checkoutLabel(50, 1, "double", "amateur")).toBe("Bull");
    // Two darts: the single leaves the Bull.
    expect(checkoutLabel(61, 3)).toBe("T15 D8");
    expect(checkoutLabel(61, 2)).toBe("T11 D14");
    expect(checkoutLabel(99, 2)).toBeNull();
    // Master out ends on a treble where that is shorter.
    expect(checkoutLabel(60, 3, "master")).toBe("T20");
    expect(checkoutLabel(47, 3, "master")).toBe("15 D16");
  });

  it("keeps to the way after a hit and finds a new one after a miss", () => {
    const plan = (rest: number, left: number, ...thrown: string[]) =>
      nextDarts(rest, left, "double", thrown.map(d))?.map((x) => x.label).join(" ");
    expect(plan(140, 3)).toBe("T20 T20 D10");
    expect(plan(80, 2, "T20")).toBe("T20 D10");
    expect(plan(80, 2, "19")).toBe("T16 D16");
    expect(plan(104, 2, "19")).toBe("T18 Bull");
    expect(plan(50, 2, "T18")).toBe("18 D16");
    expect(plan(50, 1, "T18", "1")).toBe("Bull");
    // No way out in this visit: leave a good double.
    expect(plan(102, 2, "20")).toBe("T20 10");
    expect(plan(125, 2, "T20")).toBe("T20 25");
    expect(plan(56, 1, "20", "20")).toBe("16");
  });

  it.each(["pro", "amateur"] as const)("finds a valid double-out finish for every finishable score (%s)", (level) => {
    const bogey = [159, 162, 163, 165, 166, 168, 169];
    for (let r = 2; r <= 170; r++) {
      const c = suggestCheckout(r, 3, "double", level);
      if (bogey.includes(r)) {
        expect(c, String(r)).toBeNull();
        continue;
      }
      expect(c, String(r)).not.toBeNull();
      expect(c!.reduce((s, x) => s + x.points, 0)).toBe(r);
      expect(c![c!.length - 1].multiplier).toBe(2);
      for (const left of [1, 2]) {
        const w = suggestCheckout(r, left, "double", level);
        if (!w) continue;
        expect(w.length, `${r} with ${left}`).toBeLessThanOrEqual(left);
        expect(w.reduce((s, x) => s + x.points, 0)).toBe(r);
        expect(w[w.length - 1].multiplier).toBe(2);
      }
      for (const left of [1, 2]) expect(nextDarts(r, left, "double", [], level)!.length).toBeLessThanOrEqual(left);
    }
  });
});

describe("replay", () => {
  it("plays a finished match again after a correction", () => {
    const s: X01Settings = { ...DEFAULT_SETTINGS, start: 301, legsToWin: 1 };
    const g = { id: "g", settings: s, players: ["a"], starter: 0, result: {}, finishedAt: 1, turns: [{ kind: "total", total: 180, darts: 3 }, { kind: "total", total: 121, darts: 3 }] as Turn[] };
    const first = replay(g);
    expect(replay({ ...g, turns: g.turns.map((t) => ({ ...t })) })).toBe(first);
    const fixed = replay({ ...g, turns: [{ kind: "total", total: 100, darts: 3 }, g.turns[1]] });
    expect(fixed.remaining[0]).toBe(80);
  });
});

describe("turnEnd", () => {
  const all = (m: ReturnType<typeof playMatch>) => m.legs.flatMap((l) => l.turns);

  it("shows the finished turn before the next player comes", () => {
    const m = playMatch(s501, 2, [darts("T20", "20", "5"), darts("20", "20", "20")]);
    const e = turnEnd(m, all(m)[1]);
    expect(e.current).toBe(1);
    expect(e.currentDarts.map((x) => x.label)).toEqual(["20", "20", "20"]);
    expect(e.remaining).toEqual([416, 441]);
  });

  it("keeps the leg that was just won, also when it was the match", () => {
    const solo = [nine[0], darts("1", "1", "1"), nine[1], darts("1", "1", "1"), nine[2]];
    const m = playMatch(s501, 2, solo);
    expect(m.remaining).toEqual([501, 501]);
    expect(turnEnd(m, all(m)[4])).toMatchObject({ remaining: [0, 495], current: 0, legsTotal: [1, 0], winner: null });
    const over = playMatch({ ...s501, legsToWin: 1 }, 2, solo);
    expect(over.winner).toBe(0);
    expect(turnEnd(over, all(over)[4])).toMatchObject({ remaining: [0, 495], current: 0, winner: null });
  });

  it("shows the darts of a bust up to the one that was too much", () => {
    const m = playMatch({ ...s501, start: 41 }, 2, [darts("20", "20", "5")]);
    expect(turnEnd(m, all(m)[0])).toMatchObject({ current: 0, remaining: [41, 41] });
    expect(turnEnd(m, all(m)[0]).currentDarts).toHaveLength(2);
  });
});
