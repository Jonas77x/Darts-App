import { describe, expect, it } from "vitest";
import { parseScore } from "@/vision/board";
import { DEFAULT_SETTINGS, playMatch, type Turn, type X01Settings } from "../x01";
import { dartCounts, syncVisits, type SeenVisit, type VisitLink } from "../visits";
import type { GameMode } from "../modes";

const d = (s: string) => parseScore(s)!;
const darts = (...l: string[]): Turn => ({ kind: "darts", darts: l.map(d) });
const labels = (t: Turn | undefined) => (t?.kind === "darts" ? t.darts.map((x) => x.label).join(" ") : "");
/** "T20 5? -" = T20, an unsure 5, a dart the station never saw. */
const visit = (id: number, text: string, done = false): SeenVisit => ({
  id,
  done,
  darts: text
    .split(" ")
    .filter(Boolean)
    .map((s) => (s === "-" ? { score: d("0"), missing: true, unsure: false } : { score: d(s.replace("?", "")), missing: false, unsure: s.endsWith("?") })),
});

/** A game that keeps its turns and links between calls, like the scoring screen does. */
function table(settings: Partial<X01Settings> = {}, turns: Turn[] = [], mode?: GameMode, players = ["a", "b"]) {
  const g = { id: "g", settings: { ...DEFAULT_SETTINGS, ...settings }, mode, players, turns, starter: 0 };
  let links = new Map<number, VisitLink>();
  return {
    g,
    see(...visits: SeenVisit[]) {
      const r = syncVisits(g, visits, links, (p) => p.startsWith("bot"));
      g.turns = r.turns;
      links = r.links;
      return r;
    },
    get state() {
      return playMatch(g.settings, g.players.length, g.turns, g.starter);
    },
  };
}

describe("camera visits in a game", () => {
  it("writes darts as they land and moves on after the third", () => {
    const t = table();
    t.see(visit(1, "T20"));
    expect(t.state.remaining).toEqual([441, 501]);
    expect(t.state.current).toBe(0);
    t.see(visit(1, "T20 5 1"));
    expect(t.g.turns.map(labels)).toEqual(["T20 5 1"]);
    expect(t.state.current).toBe(1);
    t.see(visit(1, "T20 5 1", true), visit(2, ""));
    t.see(visit(1, "T20 5 1", true), visit(2, "19"));
    expect(t.g.turns.map(labels)).toEqual(["T20 5 1", "19"]);
  });

  it("fills in darts that were never seen once all are pulled", () => {
    const t = table();
    t.see(visit(1, "T20"));
    t.see(visit(1, "T20 - -", true));
    expect(t.g.turns.map(labels)).toEqual(["T20 0 0"]);
    expect(t.state.current).toBe(1);
  });

  it("takes over late darts, better measurements and darts that vanish again", () => {
    const t = table();
    t.see(visit(1, "T20 5"));
    t.see(visit(1, "T20"));
    expect(t.g.turns.map(labels)).toEqual(["T20"]);
    t.see(visit(1, "T20 T5"));
    t.see(visit(1, "20 T5 7"));
    expect(t.g.turns.map(labels)).toEqual(["20 T5 7"]);
    const empty = table();
    empty.see(visit(1, "5"));
    empty.see(visit(1, ""));
    expect(empty.g.turns).toEqual([]);
    empty.see(visit(1, "20"));
    expect(empty.g.turns.map(labels)).toEqual(["20"]);
  });

  it("changes a finished visit without touching the turns after it", () => {
    const t = table();
    t.see(visit(1, "T20 5? 1", true), visit(2, "19 19"));
    t.see(visit(1, "T20 T5 1", true), visit(2, "19 19"));
    expect(t.g.turns.map(labels)).toEqual(["T20 T5 1", "19 19"]);
  });

  it("does not hand darts of a bust to the next player", () => {
    const t = table({ start: 301 }, [darts("T20", "T20", "T20"), darts("1", "1", "1"), darts("T20", "20", "1"), darts("1", "1", "1")]);
    t.see(visit(1, "T20"));
    expect(t.state.legs[0].turns[4].bust).toBe(true);
    t.see(visit(1, "T20 20 5"));
    expect(t.g.turns).toHaveLength(5);
    t.see(visit(1, "T20 20 5", true), visit(2, "7"));
    expect(labels(t.g.turns[5])).toBe("7");
    expect(t.state.current).toBe(1);
  });

  it("ends the leg with the winning dart and ignores the darts never thrown", () => {
    const t = table({ start: 301, legsToWin: 2 }, [darts("T20", "T20", "T20"), darts("1", "1", "1"), darts("T20", "20", "1"), darts("1", "1", "1")]);
    t.see(visit(1, "D20"));
    expect(t.state.legsTotal).toEqual([1, 0]);
    t.see(visit(1, "D20 - -", true), visit(2, "20"));
    expect(labels(t.g.turns[4])).toBe("D20");
    expect(t.state.current).toBe(1);
    expect(t.state.remaining).toEqual([301, 281]);
  });

  it("holds a checkout back until the unsure dart is settled", () => {
    const start = [darts("T20", "T20", "T20"), darts("1", "1", "1"), darts("T20", "1", "0"), darts("1", "1", "1")];
    const t = table({ start: 301, legsToWin: 1 }, start);
    // 60 left: 20, then D20 or 20
    const r = t.see(visit(1, "20 D20?"));
    expect(r.held).toBe(1);
    expect(labels(t.g.turns[4])).toBe("20");
    expect(t.state.winner).toBeNull();
    // even when the next player already throws
    expect(t.see(visit(1, "20 D20? -", true), visit(2, "5")).held).toBe(1);
    expect(t.g.turns).toHaveLength(5);
    // it was a single: no win, and the other player's dart counts now
    expect(t.see(visit(1, "20 20 -", true), visit(2, "5")).held).toBeNull();
    expect(t.g.turns.slice(4).map(labels)).toEqual(["20 20 0", "5"]);
    const won = table({ start: 301, legsToWin: 1 }, start);
    won.see(visit(1, "20 D20?"));
    won.see(visit(1, "20 D20"));
    expect(won.state.winner).toBe(0);
  });

  it("does not ask about darts thrown after the leg or the turn was over", () => {
    const won = table({ start: 40, out: "double", legsToWin: 1 });
    const v = visit(1, "D20 5?");
    const r = won.see(v);
    expect(r.held).toBeNull();
    expect(won.state.winner).toBe(0);
    expect(won.g.turns.map(labels)).toEqual(["D20"]);
    expect([0, 1].map((i) => dartCounts(r.links.get(1)!, v, i))).toEqual([true, false]);

    const bust = table({ start: 40, out: "double" });
    const b = visit(1, "T20 5? 1?");
    expect(dartCounts(bust.see(b).links.get(1)!, b, 1)).toBe(false);
    expect(bust.state.current).toBe(1);
    // the first dart was wrong: now the others count after all
    const fixed = visit(1, "20 5? 1?");
    expect(dartCounts(bust.see(fixed).links.get(1)!, fixed, 2)).toBe(true);
    expect(bust.g.turns.map(labels)).toEqual(["20 5 1"]);
  });

  it("keeps what was corrected in the game, also when more darts come", () => {
    const t = table();
    t.see(visit(1, "T20 5"));
    t.g.turns = [darts("T20", "T5")];
    t.see(visit(1, "T20 5 1"));
    expect(t.g.turns.map(labels)).toEqual(["T20 T5 1"]);
    t.see(visit(1, "T20 5 1", true));
    expect(t.g.turns.map(labels)).toEqual(["T20 T5 1"]);
  });

  it("leaves a dart taken back in the game alone until the visit changes", () => {
    const t = table();
    t.see(visit(1, "T20 5"));
    t.g.turns = [darts("T20")];
    t.see(visit(1, "T20 5"));
    expect(t.g.turns.map(labels)).toEqual(["T20"]);
    t.see(visit(1, "T20 20"));
    expect(t.g.turns.map(labels)).toEqual(["T20 20"]);
  });

  it("goes on with a turn that was started on the keypad", () => {
    const t = table({}, [darts("T20")]);
    t.see(visit(4, "5 1"));
    expect(t.g.turns.map(labels)).toEqual(["T20 5 1"]);
  });

  it("waits while a bot throws", () => {
    const t = table({}, [], undefined, ["a", "bot-50"]);
    t.see(visit(1, "20 20 20", true), visit(2, "5"));
    expect(t.g.turns).toHaveLength(1);
    t.g.turns = [...t.g.turns, darts("1", "1", "1")];
    t.see(visit(1, "20 20 20", true), visit(2, "5"));
    expect(t.g.turns.map(labels)).toEqual(["20 20 20", "1 1 1", "5"]);
  });

  it("works in the other games too", () => {
    const c = table({ legsToWin: 1 }, [], "cricket");
    c.see(visit(1, "T20 5 -", true), visit(2, "T19"));
    expect(c.g.turns.map(labels)).toEqual(["T20 5 0", "T19"]);
    const solo = table({ legsToWin: 1 }, [], "bobs27", ["a"]);
    solo.see(visit(1, "D1 1 -", true), visit(2, "D2"));
    expect(solo.g.turns.map(labels)).toEqual(["D1 1 0", "D2"]);
  });
});
