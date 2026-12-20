import { describe, expect, it } from "vitest";
import { makeScore } from "@/vision/board";
import type { Turn } from "../x01";
import { modeAim, playMode } from "../modes";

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
