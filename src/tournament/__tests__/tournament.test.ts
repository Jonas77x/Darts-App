import { describe, expect, it } from "vitest";
import { buildStructure, drawnOrder, groupTable, placements, resolve, roundRobinRounds, seasonPoints, seedOrder, shuffle, type Result, type Structure } from "../tournament";
import { fillBoards } from "../scheduler";
import { playoffStructure, seasonTable } from "../season";

const P = (n: number) => Array.from({ length: n }, (_, i) => `p${i + 1}`);

/** Play everything: the better seed (lower number) always wins 3:1. */
function playAll(s: Structure, pick: (a: string, b: string) => string = (a, b) => (Number(a.slice(1)) < Number(b.slice(1)) ? a : b)) {
  const results: Record<string, Result> = {};
  for (let guard = 0; guard < 200; guard++) {
    const ready = resolve(s, results).filter((m) => m.ready);
    if (ready.length === 0) break;
    for (const m of ready) {
      const w = pick(m.playerA!, m.playerB!);
      results[m.id] = { winner: w, legsA: w === m.playerA ? 3 : 1, legsB: w === m.playerB ? 3 : 1 };
    }
  }
  return results;
}

describe("brackets", () => {
  it("orders seeds like a real draw", () => {
    expect(seedOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
  });

  it("knockout with 8 players: favourites win, places 1/2/3/3/5", () => {
    const s = buildStructure({ format: "ko", players: P(8) });
    expect(s.matches).toHaveLength(7);
    const r = playAll(s);
    const pl = placements(s, r)!;
    expect(pl.get("p1")).toBe(1);
    expect(pl.get("p2")).toBe(2);
    expect([pl.get("p3"), pl.get("p4")]).toEqual([3, 3]);
    expect(pl.get("p8")).toBe(5);
    expect(resolve(s, r).find((m) => m.round === 2)!.label).toBe("Finale");
  });

  it("knockout with 6 players gives byes to the top seeds", () => {
    const s = buildStructure({ format: "ko", players: P(6) });
    const first = resolve(s, {}).filter((m) => m.round === 0);
    expect(first.filter((m) => m.result?.walkover).map((m) => m.result!.winner).sort()).toEqual(["p1", "p2"]);
    const pl = placements(s, playAll(s))!;
    expect(pl.get("p1")).toBe(1);
    expect(pl.size).toBe(6);
  });

  it("round robin: everyone meets everyone once", () => {
    for (const n of [4, 5, 7]) {
      const pairs = roundRobinRounds(P(n)).flat().map(([a, b]) => [a, b].sort().join("-"));
      expect(new Set(pairs).size).toBe((n * (n - 1)) / 2);
      expect(pairs.length).toBe((n * (n - 1)) / 2);
    }
    const s = buildStructure({ format: "round_robin", players: P(5) });
    const pl = placements(s, playAll(s))!;
    expect(pl.get("p1")).toBe(1);
    expect(pl.get("p5")).toBe(5);
  });

  it("groups + knockout: group winners meet runners-up of the other group", () => {
    const s = buildStructure({ format: "groups_ko", players: P(8), groups: 2, advance: 2 });
    expect(Object.values(s.groups).map((g) => g.length)).toEqual([4, 4]);
    const r = playAll(s);
    const ko = resolve(s, r).filter((m) => m.stage === "ko" && m.round === 0);
    expect(ko).toHaveLength(2);
    const t = groupTable(s, r, "A");
    expect(t[0].points).toBe(6);
    const pl = placements(s, r)!;
    expect(pl.get("p1")).toBe(1);
    expect([...pl.values()].filter((x) => x >= 5)).toHaveLength(4);
  });

  it("10 players in groups + KO", () => {
    const s = buildStructure({ format: "groups_ko", players: shuffle(P(10), 7) });
    const pl = placements(s, playAll(s))!;
    expect(pl.size).toBe(10);
  });
});

describe("boards", () => {
  it("fills free boards without double-booking a player", () => {
    const s = buildStructure({ format: "round_robin", players: P(5) });
    const m = resolve(s, {});
    const a = fillBoards(m, {}, 3);
    const ids = Object.keys(a);
    expect(ids.length).toBe(2); // 5 players: at most 2 matches at once
    const players = ids.flatMap((id) => { const x = m.find((y) => y.id === id)!; return [x.playerA, x.playerB]; });
    expect(new Set(players).size).toBe(players.length);
    expect(Object.values(a).sort()).toEqual([1, 2]);
  });

  it("gives the freed board to the next match", () => {
    const s = buildStructure({ format: "ko", players: P(8) });
    let a = fillBoards(resolve(s, {}), {}, 2);
    const [first] = Object.keys(a);
    const board = a[first];
    const results: Record<string, Result> = { [first]: { winner: resolve(s, {}).find((x) => x.id === first)!.playerA!, legsA: 3, legsB: 0 } };
    a = fillBoards(resolve(s, results), a, 2);
    expect(Object.keys(a)).not.toContain(first);
    expect(Object.values(a)).toContain(board);
  });
});

describe("season", () => {
  it("adds up 5/3/2 points and makes play-offs of the top four", () => {
    expect([1, 2, 3, 4, 5].map((p) => seasonPoints(p))).toEqual([5, 3, 2, 2, 0]);
    const s = buildStructure({ format: "ko", players: P(8) });
    const evening = { structure: s, results: playAll(s) };
    const table = seasonTable([evening, evening]);
    expect(table[0]).toMatchObject({ player: "p1", points: 10, wins: 2, evenings: 2 });
    expect(table[1].points).toBe(6);
    const po = playoffStructure(table);
    const first = resolve(po, {}).filter((m) => m.round === 0).map((m) => [m.playerA, m.playerB]);
    expect(first).toEqual([[table[0].player, table[3].player], [table[1].player, table[2].player]]);
  });
});

describe("groups + KO draw", () => {
  it("never pairs two players of the same group in the first KO round", () => {
    for (const n of [4, 5, 6, 7, 8, 9, 10]) {
      for (const groups of [2, 3, 4]) {
        for (const advance of [1, 2, 3]) {
          let s;
          try {
            s = buildStructure({ format: "groups_ko", players: P(n), groups, advance });
          } catch {
            continue; // too few players for these groups
          }
          for (const m of s.matches.filter((x) => x.stage === "ko" && x.round === 0)) {
            if (m.a.kind === "group" && m.b.kind === "group") expect(`${n}/${groups}/${advance}: ${m.a.group}${m.a.rank}-${m.b.group}${m.b.rank}`).not.toMatch(/: (\w)\d-\1\d$/);
          }
        }
      }
    }
  });
});

describe("level players in a group", () => {
  const play = (s: Structure, rows: [string, string, number, number][]) => {
    const r: Record<string, Result> = {};
    for (const m of s.matches) {
      const a = (m.a as { id: string }).id;
      const b = (m.b as { id: string }).id;
      const row = rows.find(([x, y]) => (x === a && y === b) || (x === b && y === a))!;
      const [la, lb] = row[0] === a ? [row[2], row[3]] : [row[3], row[2]];
      r[m.id] = { winner: la > lb ? a : b, legsA: la, legsB: lb };
    }
    return r;
  };

  it("three who beat each other in a circle: the draw decides, and the table says so", () => {
    for (const players of [["a", "b", "c"], ["c", "a", "b"], ["b", "c", "a"], ["c", "b", "a"]]) {
      const s = buildStructure({ format: "round_robin", players });
      const r = play(s, [["a", "b", 1, 0], ["b", "c", 1, 0], ["c", "a", 1, 0]]);
      expect(groupTable(s, r, "A").map((x) => x.player)).toEqual(players);
      expect(drawnOrder(s, r, "A")).toEqual([players]);
      const [first, ...rest] = Object.keys(r);
      expect(rest).toHaveLength(2);
      expect(drawnOrder(s, { [first]: r[first] }, "A")).toEqual([]); // not finished yet
    }
  });

  it("two level players: the match between them decides, nothing is drawn", () => {
    const s = buildStructure({ format: "round_robin", players: ["d", "c", "b", "a"] });
    // a and b win two each with the same legs, a beat b
    const r = play(s, [["a", "b", 3, 1], ["a", "c", 1, 3], ["a", "d", 3, 0], ["b", "c", 3, 0], ["b", "d", 3, 1], ["c", "d", 0, 3]]);
    const t = groupTable(s, r, "A");
    expect(t.slice(0, 2).map((x) => [x.player, x.points, x.legsFor - x.legsAgainst, x.legsFor])).toEqual([["b", 4, 3, 7], ["a", 4, 3, 7]].reverse());
    expect(drawnOrder(s, r, "A")).toEqual([]);
  });
});
