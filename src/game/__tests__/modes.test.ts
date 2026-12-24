import { describe, expect, it } from "vitest";
import { makeScore } from "@/vision/board";
import type { Turn } from "../x01";
import { aimPlan, modeAim, modeTurnEnd, playMode } from "../modes";

const T = (...labels: string[]): Turn => ({
  kind: "darts",
  darts: labels.map((l) => {
    if (l === "0") return makeScore(0, 0);
    const m = l[0] === "T" ? 3 : l[0] === "D" ? 2 : 1;
    const n = Number(m > 1 ? l.slice(1) : l);
    return makeScore(n, m as 1 | 2 | 3);
  }),
});

describe("cricket", () => {
  it("closes numbers, scores only while the other has it open, wins when closed and ahead", () => {
    const turns: Turn[] = [
      T("T20", "20", "20"), // A: 20 closed + 40 points
      T("T20", "0", "0"), // B closes 20
      T("20", "0", "0"), // A: 20 is closed for both, no points
    ];
    const m = playMode("cricket", {}, 1, 2, turns);
    expect(m.leg.kind).toBe("cricket");
    if (m.leg.kind !== "cricket") return;
    expect(m.leg.score).toEqual([40, 0]);
    expect(m.current).toBe(1);
  });

  it("ends the leg as soon as all are closed", () => {
    const a = [T("T20", "T19", "T18"), T("T17", "T16", "T15")];
    const b = [T("0", "0", "0"), T("0", "0", "0")];
    const turns = [a[0], b[0], a[1], b[1], T("D25", "25", "0")];
    const m = playMode("cricket", {}, 1, 2, turns);
    expect(m.winner).toBe(0);
    expect(m.legs[0].turns[4].darts).toHaveLength(2);
  });

  it("bot goes for points when behind", () => {
    const m = playMode("cricket", {}, 1, 2, [T("T20", "T19", "19"), T("T18", "0", "0")]);
    // A leads 19:0, B has 18 closed and A not: B is behind and scores on 18.
    expect(modeAim(m, {}).label).toBe("T18");
  });
});

describe("around the clock", () => {
  it("moves on with each hit, with multi option a triple counts three", () => {
    let m = playMode("atc", {}, 1, 1, [T("1", "2", "T3")]);
    expect(m.leg.kind === "atc" && m.leg.progress[0]).toBe(3);
    m = playMode("atc", { atcMulti: true }, 1, 1, [T("1", "T2", "5")]);
    expect(m.leg.kind === "atc" && m.leg.progress[0]).toBe(5);
  });
});

describe("shanghai", () => {
  it("adds points on the round's number and decides after the last round", () => {
    const turns = [T("1", "D1", "0"), T("1", "0", "0"), T("2", "0", "0"), T("T2", "0", "0")];
    const m = playMode("shanghai", { shanghaiRounds: 2 }, 1, 2, turns);
    expect(m.leg.kind === "shanghai" && m.leg.score).toEqual([5, 7]);
    expect(m.winner).toBe(1);
  });

  it("a Shanghai wins at once", () => {
    const m = playMode("shanghai", {}, 1, 2, [T("1", "D1", "T1")]);
    expect(m.winner).toBe(0);
    expect(m.legs[0].turns[0].shanghai).toBe(true);
  });

  it("a tie after all rounds plays on", () => {
    const m = playMode("shanghai", { shanghaiRounds: 1 }, 1, 2, [T("1", "0", "0"), T("1", "0", "0")]);
    expect(m.winner).toBe(null);
    expect(m.current).toBe(0);
  });
});

describe("training drills", () => {
  it("Bob's 27 adds hits and takes the double's value on a blank round", () => {
    const m = playMode("bobs27", {}, 1, 1, [T("D1", "D1", "0"), T("0", "0", "0")]);
    // 27 + 2 + 2 = 31, then D2 missed: 31 - 4 = 27
    expect(m.leg.kind === "score" && m.leg.score[0]).toBe(27);
  });

  it("Bob's 27 ends below zero", () => {
    const turns = Array.from({ length: 5 }, () => T("0", "0", "0"));
    const m = playMode("bobs27", {}, 1, 1, turns);
    // 27 - 2 - 4 - 6 - 8 = 7, then -10 → below zero after round 5
    expect(m.winner).toBe(0);
    expect(m.leg.kind === "score" && m.leg.score[0]).toBe(-3);
  });

  it("99 darts counts points over 33 turns", () => {
    const turns = Array.from({ length: 33 }, () => T("T20", "20", "1"));
    const m = playMode("score99", {}, 1, 1, turns);
    expect(m.winner).toBe(0);
    expect(m.leg.kind === "score" && m.leg.score[0]).toBe(33 * 81);
  });

  it("doubles round only counts doubles", () => {
    const m = playMode("atc", { atcDoubles: true }, 1, 1, [T("1", "D1", "T2")]);
    expect(m.leg.kind === "atc" && m.leg.progress[0]).toBe(1);
  });
});

describe("aimPlan", () => {
  it("offers the fields for the darts that are left", () => {
    expect(aimPlan(playMode("atc", {}, 1, 1, [T("1", "2", "0")]), {})).toEqual(["3", "4", "5"]);
    expect(aimPlan(playMode("atc", { atcDoubles: true }, 1, 1, [T("D1")]), { atcDoubles: true })).toEqual(["D2", "D3"]);
    expect(aimPlan(playMode("bobs27", {}, 1, 1, [T("D1", "0", "0"), T("D2")]), {})).toEqual(["D2", "D2"]);
    expect(aimPlan(playMode("shanghai", {}, 1, 1, [T("1", "1", "0")]), {})).toEqual(["2", "2", "2"]);
    expect(aimPlan(playMode("cricket", {}, 1, 1, []), {})).toBeNull();
  });
});

describe("9 Darts Double Out", () => {
  const nine = (...turns: Turn[]) => playMode("nine", {}, 1, 1, turns);
  const state = (m: ReturnType<typeof nine>) => (m.leg.kind === "nine" ? m.leg : null)!;

  it("goes one up after a checkout, and only one with three darts lifts the base", () => {
    const three = nine(T("T20", "T11", "D14"));
    expect(state(three)).toMatchObject({ target: 122, base: 122, left: 122, hits: 1, attempts: 1, best: 121 });
    const later = nine(T("20", "20", "20"), T("T15", "D8"));
    expect(state(later)).toMatchObject({ target: 122, base: 121, left: 122, hits: 1, attempts: 1 });
    expect(later.currentDarts).toEqual([]);
    expect(later.legs[0].turns[1].nine).toMatchObject({ target: 121, before: 61, left: 0, out: true, over: true });
  });

  it("falls back to the base after nine darts", () => {
    const m = nine(T("20", "20", "20"), T("T15", "D8"), T("1", "1", "1"), T("1", "1", "1"), T("1", "1", "1"));
    expect(state(m)).toMatchObject({ target: 121, left: 121, turnsDone: 0, attempts: 2, hits: 1, best: 121 });
  });

  it("a bust ends the turn and gives the points back; a single does not finish", () => {
    const m = nine(T("T20", "20", "1"), T("20", "20"));
    expect(state(m)).toMatchObject({ left: 40, turnsDone: 2, attempts: 0 });
    expect(m.currentDarts).toEqual([]);
  });

  it("ends after ten attempts", () => {
    const miss = T("0", "0", "0");
    const m = nine(...Array.from({ length: 30 }, () => miss));
    expect(m.winner).toBe(0);
    expect(state(m).attempts).toBe(10);
    expect(nine(...Array.from({ length: 29 }, () => miss)).winner).toBeNull();
  });

  it("suggests the way out, also with fewer darts than it needs", () => {
    expect(aimPlan(nine(), {})).toHaveLength(3);
    expect(aimPlan(nine(T("1")), {})?.[0]).toBe("T20");
    expect(aimPlan(nine(T("1")), {})).toHaveLength(2);
    const last = nine(T("0", "0", "0"), T("0", "0", "0"), T("1"));
    expect(aimPlan(last, {})).toBeNull();
  });
});

describe("modeTurnEnd", () => {
  const end = (m: ReturnType<typeof playMode>) => modeTurnEnd(m, m.legs.flatMap((l) => l.turns).findLast((t) => !t.open)!);

  it("stays in the round the turn was thrown in", () => {
    const m = end(playMode("shanghai", {}, 1, 2, [T("1", "0", "1")]));
    expect(m).toMatchObject({ current: 0, leg: { score: [2, 0], turnsDone: [0, 0] } });
    expect(m.currentDarts).toHaveLength(3);
  });

  it("9 Darts Double Out: the attempt that just ended", () => {
    const failed = playMode("nine", {}, 1, 1, [T("1", "1", "1"), T("1", "1", "1"), T("1", "1", "1")]);
    expect(failed.leg).toMatchObject({ left: 121, attempts: 1, turnsDone: 0 });
    expect(end(failed).leg).toMatchObject({ target: 121, left: 112, attempts: 0, turnsDone: 2 });
    // second attempt, second turn: a bust leaves what was there before
    const bust = playMode("nine", {}, 1, 1, [T("1", "1", "1"), T("1", "1", "1"), T("1", "1", "1"), T("20", "20", "20"), T("T20")]);
    expect(end(bust).leg).toMatchObject({ left: 61, attempts: 1, turnsDone: 1 });
  });

  it("keeps the board of a leg that was just won", () => {
    const m = playMode("cricket", {}, 2, 2, [T("T20", "T19", "T18"), T("0", "0", "0"), T("T17", "T16", "T15"), T("0", "0", "0"), T("D25", "25")]);
    expect(m.leg).toMatchObject({ marks: [[0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0]] });
    expect(end(m)).toMatchObject({ current: 0, legsTotal: [1, 0], leg: { marks: [[3, 3, 3, 3, 3, 3, 3], [0, 0, 0, 0, 0, 0, 0]] } });
  });
});
